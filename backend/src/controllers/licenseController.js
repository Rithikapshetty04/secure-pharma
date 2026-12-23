const path = require("path");
const fs = require("fs");
const License = require("../../models/License");
const Organization = require("../../models/Organization");
const Verification = require("../../models/Verification");
const User = require("../../models/User");
const { logAuditAction } = require("../utils/auditLogger");
const { createNotification } = require("../services/notificationService");
const BlockchainService = require("../services/blockchainService");
const { verifyLicenseDocumentContent } = require("../services/licenseVerificationService");

const BACKEND_ROOT = path.resolve(__dirname, "../..");

/**
 * Safely resolves a stored license document path inside an allowed uploads/ directory.
 * Checks both process.cwd() and the backend package root to handle varying start directories.
 */
const resolveLicenseDocumentPath = (documentPath) => {
  if (!documentPath || typeof documentPath !== "string") {
    return { valid: false, exists: false, absolutePath: null, error: "No document path recorded." };
  }

  const candidateRoots = [
    process.cwd(),
    BACKEND_ROOT,
  ];
  const uniqueRoots = [...new Set(candidateRoots)];

  let firstValidNonExistent = null;

  for (const root of uniqueRoots) {
    const uploadsDir = path.resolve(root, "uploads");
    const absolutePath = path.isAbsolute(documentPath)
      ? path.resolve(documentPath)
      : path.resolve(root, documentPath);

    const insideUploads =
      absolutePath === uploadsDir ||
      absolutePath.startsWith(uploadsDir + path.sep);

    if (!insideUploads) {
      continue;
    }

    if (fs.existsSync(absolutePath)) {
      return { valid: true, exists: true, absolutePath, error: null };
    }

    if (!firstValidNonExistent) {
      firstValidNonExistent = absolutePath;
    }
  }

  // Also check basename under backend uploads/licenses for legacy relative entries
  const baseName = path.basename(documentPath);
  if (baseName) {
    for (const root of uniqueRoots) {
      const uploadsDir = path.resolve(root, "uploads");
      const fallbackPath = path.resolve(root, "uploads", "licenses", baseName);
      if (fallbackPath.startsWith(uploadsDir + path.sep) && fs.existsSync(fallbackPath)) {
        return { valid: true, exists: true, absolutePath: fallbackPath, error: null };
      }
    }
  }

  if (firstValidNonExistent) {
    return {
      valid: true,
      exists: false,
      absolutePath: firstValidNonExistent,
      error: "Document file does not exist on storage.",
    };
  }

  return { valid: false, exists: false, absolutePath: null, error: "Invalid document storage path." };
};

/**
 * Inspects file magic bytes to verify genuine JPEG, PNG, or PDF content.
 */
const detectFileSignature = (filePath) => {
  const fd = fs.openSync(filePath, "r");
  const buffer = Buffer.alloc(12);
  let bytesRead = 0;
  try {
    bytesRead = fs.readSync(fd, buffer, 0, 12, 0);
  } finally {
    fs.closeSync(fd);
  }

  const head = buffer.subarray(0, bytesRead);
  if (bytesRead >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    return { detectedType: "image/jpeg", label: "JPEG Image" };
  }
  if (
    bytesRead >= 8 &&
    head[0] === 0x89 &&
    head[1] === 0x50 &&
    head[2] === 0x4e &&
    head[3] === 0x47 &&
    head[4] === 0x0d &&
    head[5] === 0x0a &&
    head[6] === 0x1a &&
    head[7] === 0x0a
  ) {
    return { detectedType: "image/png", label: "PNG Image" };
  }
  if (bytesRead >= 5 && head.subarray(0, 5).toString("ascii") === "%PDF-") {
    return { detectedType: "application/pdf", label: "PDF Document" };
  }
  return { detectedType: "unknown", label: "Unrecognized / Non-standard File" };
};


const getAllLicenses = async (req, res, next) => {
  try {
    const { status, type, role, expiry, search, page = 1, limit = 10 } = req.query;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10) || 10));
    const skip = (pageNum - 1) * limitNum;

    // Auto-detect expired licenses
    const now = new Date();
    await License.updateMany(
      {
        expiryDate: { $lt: now },
        verificationStatus: { $in: ["APPROVED", "VERIFIED"] },
      },
      { verificationStatus: "EXPIRED" }
    );

    const filter = {};

    // 1. Verification Status Filter
    if (status && status.toUpperCase() !== "ALL") {
      if (status.toUpperCase() === "APPROVED" || status.toUpperCase() === "VERIFIED") {
        filter.verificationStatus = { $in: ["APPROVED", "VERIFIED"] };
      } else {
        filter.verificationStatus = status.toUpperCase();
      }
    }

    // 2. Role / License Type Filter
    const targetType = (type || role || "").toUpperCase();
    if (targetType && targetType !== "ALL") {
      if (targetType === "MANUFACTURER") filter.licenseType = "MANUFACTURING";
      else if (targetType === "DISTRIBUTOR") filter.licenseType = "WHOLESALE";
      else if (targetType === "PHARMACY") filter.licenseType = "PHARMACY";
      else filter.licenseType = targetType;
    }

    // 3. Expiry Filter
    if (expiry && expiry.toUpperCase() !== "ALL") {
      const thirtyDaysFromNow = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      if (expiry.toUpperCase() === "EXPIRED") {
        filter.$or = [{ verificationStatus: "EXPIRED" }, { expiryDate: { $lt: now } }];
      } else if (expiry.toUpperCase() === "EXPIRING_SOON") {
        filter.expiryDate = { $gte: now, $lte: thirtyDaysFromNow };
      } else if (expiry.toUpperCase() === "VALID") {
        filter.expiryDate = { $gt: thirtyDaysFromNow };
      }
    }

    // 4. Search Filter
    if (search && typeof search === "string" && search.trim()) {
      const escapedSearch = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const searchRegex = new RegExp(escapedSearch, "i");

      const matchingOrgs = await Organization.find({
        $or: [
          { name: searchRegex },
          { registrationNumber: searchRegex },
          { contactEmail: searchRegex },
        ],
      }).select("_id");
      const orgIds = matchingOrgs.map((o) => o._id);

      const matchingUsers = await User.find({
        $or: [{ name: searchRegex }, { email: searchRegex }],
      }).select("organization");
      const userOrgIds = matchingUsers.map((u) => u.organization).filter(Boolean);

      const combinedOrgIds = [...new Set([...orgIds.map(String), ...userOrgIds.map(String)])];

      filter.$or = [
        { licenseNumber: searchRegex },
        { issuingAuthority: searchRegex },
        ...(combinedOrgIds.length > 0 ? [{ organization: { $in: combinedOrgIds } }] : []),
      ];
    }

    // Query DB
    const [licenses, total, summaryCounts] = await Promise.all([
      License.find(filter)
        .populate("organization")
        .populate("verifiedBy", "name email role")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .lean(),

      License.countDocuments(filter),

      Promise.all([
        License.countDocuments(),
        License.countDocuments({ verificationStatus: { $in: ["PENDING", "UNDER_REVIEW"] } }),
        License.countDocuments({ verificationStatus: { $in: ["APPROVED", "VERIFIED"] } }),
        License.countDocuments({ verificationStatus: "REJECTED" }),
        License.countDocuments({ $or: [{ verificationStatus: "EXPIRED" }, { expiryDate: { $lt: now } }] }),
      ]),
    ]);

    // Attach applicant user details
    const orgIdsList = licenses.map((l) => l.organization?._id).filter(Boolean);
    const users = await User.find({ organization: { $in: orgIdsList } })
      .select("name email role accountStatus organization contactPhone")
      .lean();

    const userMap = {};
    users.forEach((u) => {
      if (u.organization) {
        userMap[u.organization.toString()] = u;
      }
    });

    const formattedLicenses = licenses.map((lic) => ({
      ...lic,
      applicant: lic.organization ? userMap[lic.organization._id.toString()] || null : null,
    }));

    return res.status(200).json({
      success: true,
      data: {
        licenses: formattedLicenses,
        pagination: {
          page: pageNum,
          limit: limitNum,
          total,
          totalPages: Math.ceil(total / limitNum) || 1,
        },
        summary: {
          total: summaryCounts[0],
          pending: summaryCounts[1],
          approved: summaryCounts[2],
          rejected: summaryCounts[3],
          expired: summaryCounts[4],
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

const getLicenseById = async (req, res, next) => {
  try {
    const { id } = req.params;
    const license = await License.findById(id)
      .populate("organization")
      .populate("verifiedBy", "name email role")
      .lean();

    if (!license) {
      return res.status(404).json({
        success: false,
        message: "License not found",
      });
    }

    // Role & Ownership Access Control (IDOR Prevention)
    const isAdmin = ["SUPER_ADMIN", "ADMIN", "REGULATOR"].includes(req.user.role);
    const userOrgId = (req.user.organization?._id || req.user.organization || "").toString();
    const licenseOrgId = (license.organization?._id || license.organization || "").toString();
    const isOwner = Boolean(userOrgId && licenseOrgId && userOrgId === licenseOrgId);

    if (!isAdmin && !isOwner) {
      return res.status(403).json({
        success: false,
        message: "Access forbidden: You do not have authorization to view this organization's license.",
      });
    }

    const verifications = await Verification.find({ license: license._id })
      .populate("verifiedBy", "name email role")
      .sort({ createdAt: -1 })
      .lean();

    const users = await User.find({ organization: license.organization?._id })
      .select("-password -resetPasswordToken -resetPasswordExpires")
      .lean();

    return res.status(200).json({
      success: true,
      license: {
        ...license,
        users,
        verifications,
      },
    });
  } catch (error) {
    next(error);
  }
};

const getLicenseDocument = async (req, res, next) => {
  try {
    const { id } = req.params;
    let license = null;

    if (id.match(/^[0-9a-fA-F]{24}$/)) {
      license = await License.findById(id);
    }
    if (!license) {
      license = await License.findOne({
        $or: [
          { licenseNumber: id.trim().toUpperCase() },
          { documentPath: id },
          { documentPath: `uploads/licenses/${path.basename(id)}` },
        ],
      });
    }

    if (!license || !license.documentPath) {
      return res.status(404).json({
        success: false,
        message: "License document file not found.",
      });
    }

    // Access control: Admin or user belonging to license organization
    const isAdmin = ["SUPER_ADMIN", "ADMIN", "REGULATOR"].includes(req.user.role);
    const userOrgId = (req.user.organization?._id || req.user.organization || "").toString();
    const licenseOrgId = (license.organization?._id || license.organization || "").toString();
    const isOwner = Boolean(userOrgId && licenseOrgId && userOrgId === licenseOrgId);

    if (!isAdmin && !isOwner) {
      return res.status(403).json({
        success: false,
        message: "Access forbidden: You are not authorized to view this protected document.",
      });
    }

    const resolved = resolveLicenseDocumentPath(license.documentPath);
    if (!resolved.valid) {
      return res.status(400).json({
        success: false,
        message: resolved.error || "Invalid document storage path.",
      });
    }

    if (!resolved.exists) {
      return res.status(404).json({
        success: false,
        message: resolved.error || "Document file does not exist on storage.",
      });
    }

    const absolutePath = resolved.absolutePath;
    const ext = path.extname(absolutePath).toLowerCase();
    let contentType = "application/octet-stream";
    if (ext === ".pdf") contentType = "application/pdf";
    else if (ext === ".jpg" || ext === ".jpeg") contentType = "image/jpeg";
    else if (ext === ".png") contentType = "image/png";

    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Disposition", `inline; filename="${path.basename(absolutePath)}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    return res.sendFile(absolutePath);
  } catch (error) {
    next(error);
  }
};

const createLicense = async (req, res, next) => {
  try {
    const { organizationId, licenseNumber, licenseType, issuingAuthority, issueDate, expiryDate } = req.body;

    if (!licenseNumber || !licenseType) {
      return res.status(400).json({
        success: false,
        message: "License number and license type are required.",
      });
    }

    const normalizedLicenseNumber = licenseNumber.trim().toUpperCase();
    const existing = await License.findOne({ licenseNumber: normalizedLicenseNumber });
    if (existing) {
      return res.status(409).json({
        success: false,
        message: `License with number '${normalizedLicenseNumber}' already exists.`,
      });
    }

    const isAdmin = ["SUPER_ADMIN", "ADMIN", "REGULATOR"].includes(req.user.role);
    const orgId = isAdmin && organizationId ? organizationId : (req.user.organization?._id || req.user.organization);
    const docPath = req.file ? req.file.path : null;
    const documentHash = docPath ? BlockchainService.generateDocumentHash(docPath) : null;

    const license = await License.create({
      organization: orgId,
      licenseNumber: normalizedLicenseNumber,
      licenseType: licenseType.toUpperCase().trim(),
      issuingAuthority: issuingAuthority || "Federal Drug Control Agency",
      issueDate: issueDate ? new Date(issueDate) : new Date(),
      expiryDate: expiryDate ? new Date(expiryDate) : undefined,
      documentPath: docPath,
      documentHash,
      verificationStatus: "PENDING",
    });

    await createNotification({
      recipientRole: "REGULATOR",
      type: "LICENSE_SUBMITTED",
      title: "New Pharmaceutical License Uploaded",
      message: `License #${license.licenseNumber} submitted for verification.`,
      relatedEntity: "License",
      relatedEntityId: license._id,
    });

    await logAuditAction({
      userId: req.user._id,
      organization: orgId,
      action: "LICENSE_SUBMITTED",
      entityType: "License",
      entityId: license._id,
      details: { licenseNumber: license.licenseNumber, licenseType: license.licenseType },
      req,
    });

    return res.status(201).json({
      success: true,
      message: "License submitted successfully",
      license,
    });
  } catch (error) {
    next(error);
  }
};

const updateLicense = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { issuingAuthority, issueDate, expiryDate } = req.body;

    const license = await License.findById(id);
    if (!license) {
      return res.status(404).json({
        success: false,
        message: "License not found",
      });
    }

    // IDOR check: Only owner organization or admin can update license
    const isAdmin = ["SUPER_ADMIN", "ADMIN", "REGULATOR"].includes(req.user.role);
    const userOrgId = (req.user.organization?._id || req.user.organization || "").toString();
    const licenseOrgId = (license.organization?._id || license.organization || "").toString();
    const isOwner = Boolean(userOrgId && licenseOrgId && userOrgId === licenseOrgId);

    if (!isAdmin && !isOwner) {
      return res.status(403).json({
        success: false,
        message: "Access forbidden: You do not have authorization to update this license.",
      });
    }

    if (issuingAuthority) license.issuingAuthority = issuingAuthority.trim();
    if (issueDate) license.issueDate = new Date(issueDate);
    if (expiryDate) license.expiryDate = new Date(expiryDate);
    if (req.file) {
      license.documentPath = req.file.path;
      license.documentHash = BlockchainService.generateDocumentHash(req.file.path);
    }

    await license.save();

    await logAuditAction({
      userId: req.user._id,
      organization: license.organization,
      action: "LICENSE_UPDATED",
      entityType: "License",
      entityId: license._id,
      details: { licenseNumber: license.licenseNumber },
      req,
    });

    return res.status(200).json({
      success: true,
      message: "License updated successfully",
      license,
    });
  } catch (error) {
    next(error);
  }
};

const approveLicense = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { remarks } = req.body;

    const license = await License.findById(id).populate("organization");
    if (!license) {
      return res.status(404).json({
        success: false,
        message: "License not found",
      });
    }

    // Double-review protection
    if (license.verificationStatus === "APPROVED" || license.verificationStatus === "VERIFIED") {
      return res.status(400).json({
        success: false,
        message: "Double-Review Conflict: This license has already been approved.",
      });
    }
    if (license.verificationStatus === "REJECTED") {
      return res.status(400).json({
        success: false,
        message: "Double-Review Conflict: This license has already been rejected.",
      });
    }

    const previousStatus = license.verificationStatus;
    license.verificationStatus = "APPROVED";
    license.verifiedBy = req.user._id;
    license.verifiedDate = new Date();
    license.rejectionReason = undefined;
    await license.save();

    if (license.organization) {
      await Organization.findByIdAndUpdate(license.organization._id, {
        status: "APPROVED",
        rejectionReason: undefined,
      });

      await User.updateMany(
        { organization: license.organization._id },
        { accountStatus: "APPROVED", rejectionReason: undefined }
      );
    }

    const verification = await Verification.create({
      license: license._id,
      organization: license.organization?._id,
      status: "APPROVED",
      verifiedBy: req.user._id,
      verificationDate: new Date(),
      remarks: remarks || "License verified and approved by regulatory authority.",
    });

    await createNotification({
      recipientOrg: license.organization?._id,
      type: "LICENSE_APPROVED",
      title: "License Approved & Verified!",
      message: `Your license #${license.licenseNumber} has been verified and approved. You now have full operational access to the platform.`,
      relatedEntity: "License",
      relatedEntityId: license._id,
    });

    await logAuditAction({
      userId: req.user._id,
      organization: license.organization?._id,
      action: "LICENSE_APPROVED",
      entityType: "License",
      entityId: license._id,
      details: {
        previousStatus,
        newStatus: "APPROVED",
        licenseNumber: license.licenseNumber,
        organizationName: license.organization?.name,
        remarks: verification.remarks,
      },
      req,
    });

    return res.status(200).json({
      success: true,
      message: "License successfully verified and approved.",
      license,
      verification,
    });
  } catch (error) {
    next(error);
  }
};

const rejectLicense = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { reason, remarks } = req.body;

    const rejectionReason = (reason || remarks || "").trim();
    if (!rejectionReason) {
      return res.status(400).json({
        success: false,
        message: "A clear rejection reason is required before rejecting a license.",
      });
    }

    const license = await License.findById(id).populate("organization");
    if (!license) {
      return res.status(404).json({
        success: false,
        message: "License not found",
      });
    }

    // Double-review protection
    if (license.verificationStatus === "APPROVED" || license.verificationStatus === "VERIFIED") {
      return res.status(400).json({
        success: false,
        message: "Double-Review Conflict: This license has already been approved.",
      });
    }
    if (license.verificationStatus === "REJECTED") {
      return res.status(400).json({
        success: false,
        message: "Double-Review Conflict: This license has already been rejected.",
      });
    }

    const previousStatus = license.verificationStatus;
    license.verificationStatus = "REJECTED";
    license.rejectionReason = rejectionReason;
    license.verifiedBy = req.user._id;
    license.verifiedDate = new Date();
    await license.save();

    if (license.organization) {
      await Organization.findByIdAndUpdate(license.organization._id, {
        status: "REJECTED",
        rejectionReason,
      });

      await User.updateMany(
        { organization: license.organization._id },
        { accountStatus: "REJECTED", rejectionReason }
      );
    }

    const verification = await Verification.create({
      license: license._id,
      organization: license.organization?._id,
      status: "REJECTED",
      verifiedBy: req.user._id,
      verificationDate: new Date(),
      remarks: rejectionReason,
    });

    await createNotification({
      recipientOrg: license.organization?._id,
      type: "LICENSE_REJECTED",
      title: "License Application Rejected",
      message: `Your license #${license.licenseNumber} was rejected. Reason: ${rejectionReason}`,
      relatedEntity: "License",
      relatedEntityId: license._id,
    });

    await logAuditAction({
      userId: req.user._id,
      organization: license.organization?._id,
      action: "LICENSE_REJECTED",
      entityType: "License",
      entityId: license._id,
      details: {
        previousStatus,
        newStatus: "REJECTED",
        licenseNumber: license.licenseNumber,
        organizationName: license.organization?.name,
        reason: rejectionReason,
      },
      req,
    });

    return res.status(200).json({
      success: true,
      message: "License application rejected.",
      license,
      verification,
    });
  } catch (error) {
    next(error);
  }
};


const validateLicense = async (req, res, next) => {
  try {
    const { id } = req.params;
    const license = await License.findById(id)
      .populate("organization")
      .lean();

    if (!license) {
      return res.status(404).json({
        success: false,
        message: "License not found",
      });
    }

    const checks = [];
    const now = new Date();
    const resolved = resolveLicenseDocumentPath(license.documentPath);
    let fileSizeBytes = null;
    let detectedSignature = null;
    let computedHash = null;
    let fileName = license.documentPath ? path.basename(license.documentPath) : null;

    // 1. Document presence check
    if (!license.documentPath) {
      checks.push({
        key: "documentExists",
        label: "License Document Uploaded",
        status: "FAIL",
        detail: "No license photo or PDF document is attached to this record.",
      });
    } else if (!resolved.valid) {
      checks.push({
        key: "documentExists",
        label: "License Document Uploaded",
        status: "FAIL",
        detail: "Stored document path is outside the protected uploads directory.",
      });
    } else if (!resolved.exists) {
      checks.push({
        key: "documentExists",
        label: "License Document Uploaded",
        status: "FAIL",
        detail: "Document record exists in database, but the file is missing from server storage.",
      });
    } else {
      const stats = fs.statSync(resolved.absolutePath);
      fileSizeBytes = stats.size;
      fileName = path.basename(resolved.absolutePath);
      checks.push({
        key: "documentExists",
        label: "License Document Uploaded",
        status: stats.size > 0 ? "PASS" : "FAIL",
        detail:
          stats.size > 0
            ? `File found on storage (${fileName}, ${(stats.size / 1024).toFixed(1)} KB).`
            : "Uploaded file is empty (0 bytes).",
      });
    }

    // 2. File signature (magic bytes) & extension match
    if (resolved.exists && fileSizeBytes !== null) {
      const ext = path.extname(resolved.absolutePath).toLowerCase();
      const expectedMime =
        ext === ".pdf"
          ? "application/pdf"
          : ext === ".png"
          ? "image/png"
          : ext === ".jpg" || ext === ".jpeg"
          ? "image/jpeg"
          : "unknown";

      detectedSignature = detectFileSignature(resolved.absolutePath);

      if (detectedSignature.detectedType === "unknown") {
        checks.push({
          key: "documentSignature",
          label: "File Format & Magic Bytes",
          status: "FAIL",
          detail: `File does not appear to be a valid JPEG, PNG, or PDF (extension: ${ext || "none"}).`,
        });
      } else if (expectedMime !== detectedSignature.detectedType) {
        checks.push({
          key: "documentSignature",
          label: "File Format & Magic Bytes",
          status: "FAIL",
          detail: `File extension (${ext}) does not match actual content (${detectedSignature.label}).`,
        });
      } else if (fileSizeBytes < 1024) {
        checks.push({
          key: "documentSignature",
          label: "File Format & Magic Bytes",
          status: "WARN",
          detail: `Valid ${detectedSignature.label} header, but file is very small (${fileSizeBytes} bytes) and may be a placeholder or unreadable.`,
        });
      } else {
        checks.push({
          key: "documentSignature",
          label: "File Format & Magic Bytes",
          status: "PASS",
          detail: `Verified genuine ${detectedSignature.label} (${(fileSizeBytes / 1024).toFixed(1)} KB).`,
        });
      }
    } else {
      checks.push({
        key: "documentSignature",
        label: "File Format & Magic Bytes",
        status: "FAIL",
        detail: "Cannot inspect file signature because the document is unavailable.",
      });
    }

    // 3. SHA-256 document integrity check
    if (resolved.exists) {
      computedHash = BlockchainService.generateDocumentHash(resolved.absolutePath);
      if (!license.documentHash) {
        checks.push({
          key: "documentIntegrity",
          label: "SHA-256 Document Integrity",
          status: "WARN",
          detail: "No original SHA-256 hash was stored at upload time; cannot confirm tamper status.",
        });
      } else if (computedHash.toLowerCase() === license.documentHash.trim().toLowerCase()) {
        checks.push({
          key: "documentIntegrity",
          label: "SHA-256 Document Integrity",
          status: "PASS",
          detail: "Live file hash matches the SHA-256 digest recorded on upload (not tampered).",
        });
      } else {
        checks.push({
          key: "documentIntegrity",
          label: "SHA-256 Document Integrity",
          status: "FAIL",
          detail: "TAMPER ALERT: Live file SHA-256 hash does NOT match the stored upload digest.",
        });
      }
    } else {
      checks.push({
        key: "documentIntegrity",
        label: "SHA-256 Document Integrity",
        status: license.documentHash ? "FAIL" : "WARN",
        detail: license.documentHash
          ? "Cannot verify SHA-256 integrity because the document file is missing from storage."
          : "No document or hash available to verify.",
      });
    }

    // 4. License number format & uniqueness check
    const rawNum = (license.licenseNumber || "").trim();
    const formatOk = /^[A-Z0-9][A-Z0-9\-_/]{3,49}$/i.test(rawNum);
    const duplicateCount = rawNum
      ? await License.countDocuments({
          _id: { $ne: license._id },
          licenseNumber: rawNum.toUpperCase(),
        })
      : 0;

    if (!rawNum) {
      checks.push({
        key: "licenseNumberFormat",
        label: "License Number Format & Uniqueness",
        status: "FAIL",
        detail: "License number is missing.",
      });
    } else if (!formatOk) {
      checks.push({
        key: "licenseNumberFormat",
        label: "License Number Format & Uniqueness",
        status: "FAIL",
        detail: `License number "${rawNum}" has an invalid format (expected 4-50 alphanumeric, hyphen, underscore, or slash characters).`,
      });
    } else if (duplicateCount > 0) {
      checks.push({
        key: "licenseNumberFormat",
        label: "License Number Format & Uniqueness",
        status: "FAIL",
        detail: `Duplicate license number detected (${duplicateCount} other record(s) share "${rawNum}").`,
      });
    } else {
      checks.push({
        key: "licenseNumberFormat",
        label: "License Number Format & Uniqueness",
        status: "PASS",
        detail: `"${rawNum}" matches expected format and is unique in the registry.`,
      });
    }

    // 5. Issue & expiry date validation
    const issueDate = license.issueDate ? new Date(license.issueDate) : null;
    const expiryDate = license.expiryDate ? new Date(license.expiryDate) : null;
    const issueValid = Boolean(issueDate && !isNaN(issueDate.getTime()));
    const expiryValid = Boolean(expiryDate && !isNaN(expiryDate.getTime()));

    if (!expiryValid) {
      checks.push({
        key: "expiryValidity",
        label: "Date & Expiry Validity",
        status: "WARN",
        detail: "Expiry date is missing or unreadable; confirm manually from the license photo.",
      });
    } else if (issueValid && issueDate > expiryDate) {
      checks.push({
        key: "expiryValidity",
        label: "Date & Expiry Validity",
        status: "FAIL",
        detail: "Invalid date range: issue date is later than expiry date.",
      });
    } else if (expiryDate < now) {
      const daysAgo = Math.floor((now.getTime() - expiryDate.getTime()) / (1000 * 60 * 60 * 24));
      checks.push({
        key: "expiryValidity",
        label: "Date & Expiry Validity",
        status: "FAIL",
        detail: `License expired ${daysAgo} day(s) ago (on ${expiryDate.toLocaleDateString()}).`,
      });
    } else {
      const daysLeft = Math.ceil((expiryDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
      checks.push({
        key: "expiryValidity",
        label: "Date & Expiry Validity",
        status: daysLeft <= 30 ? "WARN" : "PASS",
        detail:
          daysLeft <= 30
            ? `Expiring soon: ${daysLeft} day(s) remaining (expires ${expiryDate.toLocaleDateString()}).`
            : `Valid operational window (${daysLeft} day(s) remaining until ${expiryDate.toLocaleDateString()}).`,
      });
    }

    // 6. Organization linkage check
    if (!license.organization) {
      checks.push({
        key: "organizationLinked",
        label: "Organization Record Linked",
        status: "FAIL",
        detail: "No organization record is linked to this license.",
      });
    } else {
      const orgStatus = license.organization.status || "UNKNOWN";
      checks.push({
        key: "organizationLinked",
        label: "Organization Record Linked",
        status: orgStatus === "SUSPENDED" ? "FAIL" : "PASS",
        detail: `Linked to ${license.organization.name} (${license.organization.type}) — Status: ${orgStatus}.`,
      });
    }

    // 7. Real document content verification (OCR for images / text extraction for PDFs)
    let ocrMeta = null;
    if (resolved.exists && detectedSignature && detectedSignature.detectedType !== "unknown") {
      const contentResult = await verifyLicenseDocumentContent(
        resolved.absolutePath,
        detectedSignature.detectedType,
        computedHash || "",
        license
      );
      checks.push(...contentResult.checks);
      ocrMeta = contentResult.ocrMeta;
    } else {
      checks.push({
        key: "documentContent",
        label: "Pharmaceutical License Content (OCR)",
        status: "FAIL",
        detail: "Cannot inspect document content because a valid image or PDF file is unavailable.",
      });
      checks.push({
        key: "licenseNumberMatch",
        label: "License Number Match in Document",
        status: "FAIL",
        detail: "Cannot match license number because the document could not be read.",
      });
      checks.push({
        key: "organizationNameMatch",
        label: "Organization Name Match in Document",
        status: "FAIL",
        detail: "Cannot match organization name because the document could not be read.",
      });
    }

    const hasFail = checks.some((c) => c.status === "FAIL");
    const hasWarn = checks.some((c) => c.status === "WARN");
    const overallStatus = hasFail ? "INVALID" : hasWarn ? "WARNING" : "VALID";

    const passCount = checks.filter((c) => c.status === "PASS").length;
    const warnCount = checks.filter((c) => c.status === "WARN").length;
    const failCount = checks.filter((c) => c.status === "FAIL").length;

    return res.status(200).json({
      success: true,
      validation: {
        overallStatus,
        summary: {
          total: checks.length,
          passed: passCount,
          warnings: warnCount,
          failed: failCount,
        },
        checks,
        documentMeta: {
          exists: Boolean(resolved.exists),
          fileName,
          fileSizeBytes,
          detectedType: detectedSignature?.detectedType || null,
          detectedLabel: detectedSignature?.label || null,
          storedHash: license.documentHash || null,
          computedHash,
        },
        ocrMeta,
        checkedAt: new Date().toISOString(),
        disclaimer:
          "Automated checks validate file existence, magic-byte format, SHA-256 integrity, OCR/PDF pharmaceutical license content, license number & organization match, uniqueness, and expiry. Final authenticity against the issuing authority must be confirmed visually.",
      },
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getAllLicenses,
  getLicenseById,
  getLicenseDocument,
  validateLicense,
  createLicense,
  updateLicense,
  approveLicense,
  rejectLicense,
};

