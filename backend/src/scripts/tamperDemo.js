const mongoose = require('mongoose');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
require('../../models/Product');
require('../../models/Organization');
const Batch = require('../../models/Batch');

async function main() {
  const mode = process.argv[2] || 'flag';
  const uri = process.env.MONGODB_URI;

  console.log(`Connecting to MongoDB...`);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000, tlsAllowInvalidCertificates: true });

  const targetBatchNumber = 'BATCH-2026-TEST-001';
  const batch = await Batch.findOne({ batchNumber: targetBatchNumber });

  if (!batch) {
    console.error(`Batch '${targetBatchNumber}' not found!`);
    await mongoose.disconnect();
    process.exit(1);
  }

  if (mode === 'restore') {
    batch.status = 'DELIVERED';
    batch.quantity = 15000;
    batch.flagReason = undefined;
    batch.recallReason = undefined;
    await batch.save();

    console.log(`\n============================================================`);
    console.log(`SUCCESSFULLY RESTORED BATCH: ${targetBatchNumber}`);
    console.log(`Status: DELIVERED | Quantity: 15000 | Flag Reason: Cleared`);
    console.log(`============================================================\n`);
  } else {
    // Tamper & Flag mode
    batch.status = 'FLAGGED';
    batch.quantity = 99999; // Tampered quantity (original was 15000)
    batch.flagReason = 'SECURITY ALERT: Physical packaging tamper reported at distribution facility. Discrepancy detected in serialized unit count.';
    await batch.save();

    console.log(`\n============================================================`);
    console.log(`SUCCESSFULLY APPLIED TAMPER & REGULATORY FLAG TO: ${targetBatchNumber}`);
    console.log(`Status: FLAGGED`);
    console.log(`Quantity: 99999 (Tampered from original 15000)`);
    console.log(`Flag Reason: ${batch.flagReason}`);
    console.log(`QR Identifier: ${batch.qrIdentifier}`);
    console.log(`============================================================\n`);
  }

  await mongoose.disconnect();
}

main().catch(err => {
  console.error('Error:', err.message);
  process.exit(1);
});
