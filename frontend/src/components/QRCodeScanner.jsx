import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import jsQR from 'jsqr';
import {
  Camera,
  Keyboard,
  Upload,
  Search,
  AlertCircle,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';

export default function QRCodeScanner({ onScanComplete }) {
  const [activeTab, setActiveTab] = useState('camera');
  const [inputVal, setInputVal] = useState('');
  const [inputError, setInputError] = useState(null);

  // Camera states: 'INITIAL' | 'STARTING' | 'GRANTED' | 'DENIED' | 'UNAVAILABLE' | 'ERROR'
  const [cameraState, setCameraState] = useState('INITIAL');
  const [cameraErrorMessage, setCameraErrorMessage] = useState('');
  const [detectedCode, setDetectedCode] = useState('');

  // File upload states
  const [uploadLoading, setUploadLoading] = useState(false);
  const [uploadError, setUploadError] = useState(null);

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const animationFrameRef = useRef(null);
  const requestIdRef = useRef(0);
  const lastScanTimeRef = useRef(0);
  const detectedRef = useRef(false);
  const isMountedRef = useRef(true);
  const navigate = useNavigate();

  const sampleBatches = [
    { label: 'Verified Active Batch', id: 'BATCH-2026-TEST-001' },
    { label: 'Amoxicillin 500mg', id: 'AMOX-BATCH-892' },
    { label: 'mRNA Vaccine', id: 'VAX-COV26-440' },
    { label: 'Unregistered / Counterfeit', id: 'UNREGISTERED-999' },
  ];

  // Decode a QR code from a video frame or image element using jsQR
  const decodeWithJsQR = useCallback((source, sourceWidth, sourceHeight, maxDim = 800) => {
    if (!sourceWidth || !sourceHeight) return null;

    const canvas = canvasRef.current || document.createElement('canvas');
    canvasRef.current = canvas;

    const scale = Math.min(1, maxDim / Math.max(sourceWidth, sourceHeight));
    const width = Math.max(1, Math.floor(sourceWidth * scale));
    const height = Math.max(1, Math.floor(sourceHeight * scale));

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(source, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    const result = jsQR(imageData.data, imageData.width, imageData.height, {
      inversionAttempts: 'attemptBoth',
    });

    return result && result.data ? result.data : null;
  }, []);

  // Release camera tracks, animation frame, and video element binding safely
  const releaseCameraStream = useCallback(() => {
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, []);

  // Stop camera stream and reset UI state
  const stopCamera = useCallback(() => {
    requestIdRef.current += 1;
    releaseCameraStream();
    if (isMountedRef.current) {
      setCameraState('INITIAL');
      setDetectedCode('');
    }
  }, [releaseCameraStream]);

  // Extract clean Batch ID from URL or raw text
  const extractBatchId = useCallback((text) => {
    if (!text) return '';
    const trimmed = text.trim();

    // Check if it's a URL matching /verify/:id
    try {
      if (trimmed.includes('/verify/')) {
        const parts = trimmed.split('/verify/');
        if (parts.length > 1) {
          const pathEnd = parts[1].split('?')[0].split('#')[0];
          return decodeURIComponent(pathEnd);
        }
      }
    } catch {
      // Fallthrough to raw text
    }

    return trimmed;
  }, []);

  const handleExtractedIdentifier = useCallback(
    (rawIdentifier) => {
      const cleanId = extractBatchId(rawIdentifier);
      if (!cleanId) return;

      stopCamera();

      if (onScanComplete) {
        onScanComplete(cleanId);
      } else {
        navigate(`/verify/${encodeURIComponent(cleanId)}`);
      }
    },
    [extractBatchId, navigate, onScanComplete, stopCamera]
  );

  // Continuous scanning detection loop using BarcodeDetector (when available) + jsQR fallback
  const startScanningLoop = useCallback(
    async (currentRequestId) => {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }

      let barcodeDetector = null;
      if ('BarcodeDetector' in window) {
        try {
          let formats = ['qr_code'];
          if (typeof window.BarcodeDetector.getSupportedFormats === 'function') {
            const supported = await window.BarcodeDetector.getSupportedFormats();
            if (
              !isMountedRef.current ||
              currentRequestId !== requestIdRef.current ||
              !streamRef.current
            ) {
              return;
            }
            const desired = ['qr_code', 'code_128', 'data_matrix'].filter((fmt) =>
              supported.includes(fmt)
            );
            formats = desired;
          }
          if (formats.length > 0) {
            barcodeDetector = new window.BarcodeDetector({ formats });
          }
        } catch {
          barcodeDetector = null;
        }
      }

      const scan = async (timestamp) => {
        if (
          !isMountedRef.current ||
          currentRequestId !== requestIdRef.current ||
          !streamRef.current ||
          detectedRef.current
        ) {
          return;
        }

        const video = videoRef.current;
        if (
          video &&
          video.readyState >= video.HAVE_CURRENT_DATA &&
          video.videoWidth > 0 &&
          video.videoHeight > 0 &&
          timestamp - lastScanTimeRef.current >= 150
        ) {
          lastScanTimeRef.current = timestamp;
          let rawValue = null;

          // 1. Try native BarcodeDetector if available
          if (barcodeDetector) {
            try {
              const barcodes = await barcodeDetector.detect(video);
              if (barcodes && barcodes.length > 0 && barcodes[0].rawValue) {
                rawValue = barcodes[0].rawValue;
              }
            } catch {
              // Fall back to jsQR on the same frame
              barcodeDetector = null;
            }
          }

          // Check cancellation after async BarcodeDetector call
          if (
            !isMountedRef.current ||
            currentRequestId !== requestIdRef.current ||
            !streamRef.current ||
            detectedRef.current
          ) {
            return;
          }

          // 2. Decode with jsQR (works across all browsers including Windows Chrome/Firefox/Safari)
          if (!rawValue) {
            try {
              rawValue = decodeWithJsQR(video, video.videoWidth, video.videoHeight, 800);
            } catch {
              // Ignore single-frame canvas read hiccups
            }
          }

          if (rawValue && !detectedRef.current) {
            const cleanId = extractBatchId(rawValue);
            if (cleanId) {
              detectedRef.current = true;
              setDetectedCode(cleanId);
              handleExtractedIdentifier(rawValue);
              return;
            }
          }
        }

        if (
          isMountedRef.current &&
          currentRequestId === requestIdRef.current &&
          streamRef.current &&
          !detectedRef.current
        ) {
          animationFrameRef.current = requestAnimationFrame(scan);
        }
      };

      animationFrameRef.current = requestAnimationFrame(scan);
    },
    [decodeWithJsQR, extractBatchId, handleExtractedIdentifier]
  );

  // Start camera stream with cancellation guard and device-constraint fallback
  const startCamera = useCallback(async () => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    detectedRef.current = false;
    lastScanTimeRef.current = 0;
    releaseCameraStream();

    if (isMountedRef.current) {
      setCameraState('STARTING');
      setCameraErrorMessage('');
      setDetectedCode('');
    }

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      if (isMountedRef.current && requestId === requestIdRef.current) {
        setCameraState('UNAVAILABLE');
        setCameraErrorMessage(
          'Camera access requires a secure connection (HTTPS or localhost). Open the app on https:// or http://localhost, or use manual Batch ID entry.'
        );
      }
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (isMountedRef.current && requestId === requestIdRef.current) {
        setCameraState('UNAVAILABLE');
        setCameraErrorMessage('Camera API is not supported in this browser environment.');
      }
      return;
    }

    const requestStream = async () => {
      try {
        return await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
      } catch (constraintErr) {
        // Fallback to default camera if preferred rear camera constraints fail
        if (
          constraintErr.name === 'OverconstrainedError' ||
          constraintErr.name === 'ConstraintNotSatisfiedError' ||
          constraintErr.name === 'NotFoundError'
        ) {
          return await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }
        throw constraintErr;
      }
    };

    try {
      const stream = await requestStream();

      // If unmounted, tab changed, or a newer retry started while waiting, stop this stale stream
      if (!isMountedRef.current || requestId !== requestIdRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      streamRef.current = stream;

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.addEventListener('ended', () => {
          if (isMountedRef.current && requestId === requestIdRef.current) {
            releaseCameraStream();
            setCameraState('ERROR');
            setCameraErrorMessage('Camera stream ended unexpectedly. Please retry camera access.');
          }
        });
      }

      // Transition to GRANTED so <video> mounts; a dedicated effect attaches srcObject and calls play()
      setCameraState('GRANTED');
    } catch (err) {
      if (!isMountedRef.current || requestId !== requestIdRef.current) {
        return;
      }
      console.warn('Camera access error:', err);
      if (
        err.name === 'NotAllowedError' ||
        err.name === 'PermissionDeniedError' ||
        err.name === 'SecurityError'
      ) {
        setCameraState('DENIED');
        setCameraErrorMessage(
          'Camera access permission was denied. Please allow camera access in your browser settings and try again, or use manual Batch ID entry.'
        );
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        setCameraState('UNAVAILABLE');
        setCameraErrorMessage('No video input hardware device (camera) was detected.');
      } else if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
        setCameraState('ERROR');
        setCameraErrorMessage(
          'Your camera is currently in use by another application or browser tab. Close it and click Retry Camera Access.'
        );
      } else {
        setCameraState('ERROR');
        setCameraErrorMessage(err.message || 'Failed to initialize camera scanner.');
      }
    }
  }, [releaseCameraStream]);

  // Track mount status across React StrictMode simulated remounts
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Attach MediaStream to <video> once it is actually mounted in the GRANTED state
  useEffect(() => {
    if (cameraState !== 'GRANTED' || !videoRef.current || !streamRef.current) {
      return;
    }

    const video = videoRef.current;
    const currentRequestId = requestIdRef.current;
    let cancelled = false;

    video.srcObject = streamRef.current;

    const attachAndPlay = async () => {
      try {
        await video.play();
        if (
          !cancelled &&
          isMountedRef.current &&
          currentRequestId === requestIdRef.current &&
          streamRef.current
        ) {
          startScanningLoop(currentRequestId);
        }
      } catch (err) {
        if (
          !cancelled &&
          err.name !== 'AbortError' &&
          isMountedRef.current &&
          currentRequestId === requestIdRef.current
        ) {
          console.warn('Camera video playback error:', err);
          releaseCameraStream();
          setCameraState('ERROR');
          setCameraErrorMessage(
            'Camera permission was granted, but the video preview failed to start. Please retry.'
          );
        }
      }
    };

    attachAndPlay();

    return () => {
      cancelled = true;
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
    };
  }, [cameraState, releaseCameraStream, startScanningLoop]);

  // Manage camera lifecycle on tab changes and unmount
  useEffect(() => {
    if (activeTab === 'camera') {
      startCamera();
    } else {
      stopCamera();
    }
    return () => {
      requestIdRef.current += 1;
      releaseCameraStream();
    };
  }, [activeTab, startCamera, stopCamera, releaseCameraStream]);

  const handleManualSubmit = (e) => {
    e.preventDefault();
    const cleanId = extractBatchId(inputVal);

    if (!cleanId) {
      setInputError('Please enter a valid Batch ID or scan identifier.');
      return;
    }

    setInputError(null);
    handleExtractedIdentifier(cleanId);
  };

  // Decode uploaded QR code image using jsQR (with BarcodeDetector fallback)
  const handleFileUpload = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;

    setUploadError(null);
    setUploadLoading(true);

    let objectUrl = null;
    try {
      objectUrl = URL.createObjectURL(file);
      const img = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('Could not read the selected image file.'));
        image.src = objectUrl;
      });

      let decoded = decodeWithJsQR(
        img,
        img.naturalWidth || img.width,
        img.naturalHeight || img.height,
        1400
      );

      if (!decoded && 'BarcodeDetector' in window) {
        try {
          const supported =
            typeof window.BarcodeDetector.getSupportedFormats === 'function'
              ? await window.BarcodeDetector.getSupportedFormats()
              : ['qr_code'];
          const formats = ['qr_code', 'code_128', 'data_matrix'].filter((fmt) =>
            supported.includes(fmt)
          );
          if (formats.length > 0) {
            const detector = new window.BarcodeDetector({ formats });
            const results = await detector.detect(img);
            if (results && results.length > 0 && results[0].rawValue) {
              decoded = results[0].rawValue;
            }
          }
        } catch {
          // Ignore fallback errors and report no QR found
        }
      }

      if (!decoded) {
        setUploadError(
          'No QR code was detected in this image. Please upload a clearer, well-lit image of the QR code.'
        );
        return;
      }

      handleExtractedIdentifier(decoded);
    } catch (err) {
      setUploadError(err.message || 'Failed to decode the uploaded image.');
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      if (isMountedRef.current) setUploadLoading(false);
    }
  };

  return (
    <div
      style={{
        background: '#ffffff',
        borderRadius: '16px',
        border: '1px solid #e2e8f0',
        padding: '28px',
        boxShadow: '0 4px 20px rgba(0, 0, 0, 0.04)',
        maxWidth: '580px',
        margin: '0 auto',
      }}
    >
      {/* Header */}
      <div style={{ textAlign: 'center', marginBottom: '20px' }}>
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            padding: '4px 12px',
            borderRadius: '9999px',
            background: '#eff6ff',
            color: '#2563eb',
            fontSize: '0.78rem',
            fontWeight: '700',
            marginBottom: '10px',
          }}
        >
          <ShieldCheck style={{ width: '14px', height: '14px' }} />
          PUBLIC VERIFICATION SCANNER
        </div>
        <h3 style={{ fontSize: '1.35rem', fontWeight: '800', color: '#0f172a', margin: '0 0 6px' }}>
          Scan or Verify Medicine Batch
        </h3>
        <p style={{ fontSize: '0.88rem', color: '#64748b', margin: 0 }}>
          Point camera at the package QR code or enter the printed Batch ID.
        </p>
      </div>

      {/* Tabs */}
      <div
        style={{
          display: 'flex',
          gap: '6px',
          background: '#f1f5f9',
          padding: '4px',
          borderRadius: '10px',
          marginBottom: '22px',
        }}
      >
        <button
          type="button"
          onClick={() => setActiveTab('camera')}
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
            padding: '9px 12px',
            borderRadius: '8px',
            border: 'none',
            background: activeTab === 'camera' ? '#ffffff' : 'transparent',
            color: activeTab === 'camera' ? '#2563eb' : '#64748b',
            fontWeight: activeTab === 'camera' ? '700' : '600',
            fontSize: '0.85rem',
            cursor: 'pointer',
            boxShadow: activeTab === 'camera' ? '0 2px 8px rgba(0,0,0,0.06)' : 'none',
            transition: 'all 0.15s ease',
          }}
        >
          <Camera style={{ width: '16px', height: '16px' }} />
          Camera Scan
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('manual')}
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
            padding: '9px 12px',
            borderRadius: '8px',
            border: 'none',
            background: activeTab === 'manual' ? '#ffffff' : 'transparent',
            color: activeTab === 'manual' ? '#2563eb' : '#64748b',
            fontWeight: activeTab === 'manual' ? '700' : '600',
            fontSize: '0.85rem',
            cursor: 'pointer',
            boxShadow: activeTab === 'manual' ? '0 2px 8px rgba(0,0,0,0.06)' : 'none',
            transition: 'all 0.15s ease',
          }}
        >
          <Keyboard style={{ width: '16px', height: '16px' }} />
          Enter Batch ID
        </button>

        <button
          type="button"
          onClick={() => {
            setUploadError(null);
            setActiveTab('file');
          }}
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px',
            padding: '9px 12px',
            borderRadius: '8px',
            border: 'none',
            background: activeTab === 'file' ? '#ffffff' : 'transparent',
            color: activeTab === 'file' ? '#2563eb' : '#64748b',
            fontWeight: activeTab === 'file' ? '700' : '600',
            fontSize: '0.85rem',
            cursor: 'pointer',
            boxShadow: activeTab === 'file' ? '0 2px 8px rgba(0,0,0,0.06)' : 'none',
            transition: 'all 0.15s ease',
          }}
        >
          <Upload style={{ width: '16px', height: '16px' }} />
          Upload Image
        </button>
      </div>

      {/* TAB 1: CAMERA SCANNER */}
      {activeTab === 'camera' && (
        <div>
          {cameraState === 'GRANTED' ? (
            <div
              style={{
                position: 'relative',
                borderRadius: '12px',
                overflow: 'hidden',
                background: '#0f172a',
                height: '280px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />

              {/* Viewfinder Target Reticle Frame */}
              <div
                style={{
                  position: 'absolute',
                  width: '190px',
                  height: '190px',
                  border: '2px dashed #38bdf8',
                  borderRadius: '16px',
                  boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.55)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {/* Laser animation line */}
                <div
                  style={{
                    width: '100%',
                    height: '2px',
                    background: '#38bdf8',
                    boxShadow: '0 0 8px #38bdf8',
                    animation: 'pulse 1.5s ease-in-out infinite',
                  }}
                />
              </div>

              <div
                style={{
                  position: 'absolute',
                  bottom: '12px',
                  background: 'rgba(15, 23, 42, 0.8)',
                  color: '#ffffff',
                  padding: '6px 14px',
                  borderRadius: '9999px',
                  fontSize: '0.78rem',
                  fontWeight: '600',
                  backdropFilter: 'blur(4px)',
                }}
              >
                {detectedCode
                  ? `QR detected: ${detectedCode}`
                  : 'Scanning — position QR code inside frame'}
              </div>
            </div>
          ) : cameraState === 'STARTING' ? (
            <div
              style={{
                borderRadius: '12px',
                background: '#f8fafc',
                border: '1px solid #cbd5e1',
                padding: '40px 20px',
                textAlign: 'center',
              }}
            >
              <RefreshCw
                style={{
                  width: '28px',
                  height: '28px',
                  color: '#2563eb',
                  animation: 'spin 1s linear infinite',
                  margin: '0 auto 12px',
                }}
              />
              <div style={{ fontWeight: '700', color: '#0f172a', fontSize: '0.95rem' }}>
                Accessing Camera...
              </div>
              <p style={{ fontSize: '0.82rem', color: '#64748b', margin: '4px 0 0' }}>
                Requesting camera permission
              </p>
            </div>
          ) : (
            /* Permission Denied / Unavailable / Error State */
            <div
              style={{
                borderRadius: '12px',
                background: '#fef2f2',
                border: '1px solid #fecaca',
                padding: '24px 20px',
                textAlign: 'center',
              }}
            >
              <AlertCircle
                style={{ width: '32px', height: '32px', color: '#dc2626', margin: '0 auto 10px' }}
              />
              <h4 style={{ fontSize: '0.98rem', fontWeight: '700', color: '#991b1b', margin: '0 0 6px' }}>
                {cameraState === 'DENIED'
                  ? 'Camera Permission Denied'
                  : cameraState === 'UNAVAILABLE'
                  ? 'Camera Unavailable'
                  : 'Scanner Initialization Error'}
              </h4>
              <p
                style={{
                  fontSize: '0.84rem',
                  color: '#7f1d1d',
                  lineHeight: 1.5,
                  margin: '0 0 16px',
                }}
              >
                {cameraErrorMessage || 'Camera access is required to scan QR codes directly.'}
              </p>

              <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={startCamera}
                  className="btn btn-secondary btn-sm"
                  style={{ fontSize: '0.82rem', padding: '8px 16px' }}
                >
                  Retry Camera Access
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('manual')}
                  className="btn btn-primary btn-sm"
                  style={{ fontSize: '0.82rem', padding: '8px 16px' }}
                >
                  Enter Batch ID Instead
                </button>
              </div>
            </div>
          )}

          {/* Quick Demo Scan Simulation (for desktop testing) */}
          <div style={{ marginTop: '16px', textAlign: 'center' }}>
            <button
              type="button"
              onClick={() => handleExtractedIdentifier('BATCH-2026-TEST-001')}
              style={{
                background: 'none',
                border: 'none',
                color: '#2563eb',
                fontSize: '0.82rem',
                fontWeight: '600',
                cursor: 'pointer',
                textDecoration: 'underline',
              }}
            >
              Testing on desktop? Click here to simulate scanning a verified batch QR →
            </button>
          </div>
        </div>
      )}

      {/* TAB 2: MANUAL ENTRY */}
      {activeTab === 'manual' && (
        <div>
          <form onSubmit={handleManualSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div>
              <label
                htmlFor="batchIdInput"
                style={{
                  display: 'block',
                  fontSize: '0.82rem',
                  fontWeight: '600',
                  color: '#334155',
                  marginBottom: '6px',
                }}
              >
                Batch ID or QR Serialization Code *
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  id="batchIdInput"
                  type="text"
                  value={inputVal}
                  onChange={(e) => {
                    setInputVal(e.target.value);
                    if (inputError) setInputError(null);
                  }}
                  placeholder="e.g. BATCH-2026-TEST-001"
                  style={{
                    width: '100%',
                    padding: '11px 14px',
                    borderRadius: '8px',
                    border: `1px solid ${inputError ? '#ef4444' : '#cbd5e1'}`,
                    fontSize: '0.9rem',
                    fontFamily: 'monospace',
                    outline: 'none',
                  }}
                />
              </div>
              {inputError && (
                <div style={{ fontSize: '0.775rem', color: '#dc2626', marginTop: '4px', fontWeight: '500' }}>
                  {inputError}
                </div>
              )}
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              style={{
                width: '100%',
                padding: '12px 18px',
                fontSize: '0.95rem',
                fontWeight: '700',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
              }}
            >
              <Search style={{ width: '18px', height: '18px' }} />
              <span>Verify Batch Record</span>
            </button>
          </form>

          {/* Sample Shortcut Pills */}
          <div style={{ marginTop: '20px', paddingTop: '16px', borderTop: '1px solid #f1f5f9' }}>
            <div
              style={{
                fontSize: '0.75rem',
                fontWeight: '700',
                color: '#64748b',
                marginBottom: '8px',
                textTransform: 'uppercase',
              }}
            >
              Sample Identifiers
            </div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {sampleBatches.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleExtractedIdentifier(item.id)}
                  style={{
                    padding: '6px 10px',
                    borderRadius: '6px',
                    border: '1px solid #cbd5e1',
                    background: '#f8fafc',
                    color: '#334155',
                    fontSize: '0.78rem',
                    fontWeight: '600',
                    cursor: 'pointer',
                  }}
                >
                  {item.label} ({item.id})
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: FILE UPLOAD */}
      {activeTab === 'file' && (
        <div>
          <div
            style={{
              border: `2px dashed ${uploadError ? '#fca5a5' : '#cbd5e1'}`,
              borderRadius: '12px',
              padding: '36px 20px',
              textAlign: 'center',
              background: '#f8fafc',
              cursor: uploadLoading ? 'wait' : 'pointer',
            }}
          >
            <input
              type="file"
              accept="image/*"
              onChange={handleFileUpload}
              disabled={uploadLoading}
              style={{ display: 'none' }}
              id="qrImageInput"
            />
            <label
              htmlFor="qrImageInput"
              style={{ cursor: uploadLoading ? 'wait' : 'pointer', display: 'block' }}
            >
              {uploadLoading ? (
                <RefreshCw
                  style={{
                    width: '32px',
                    height: '32px',
                    color: '#2563eb',
                    animation: 'spin 1s linear infinite',
                    margin: '0 auto 10px',
                  }}
                />
              ) : (
                <Upload
                  style={{ width: '36px', height: '36px', color: '#64748b', margin: '0 auto 10px' }}
                />
              )}
              <div style={{ fontSize: '0.92rem', fontWeight: '700', color: '#0f172a', marginBottom: '4px' }}>
                {uploadLoading ? 'Scanning QR Code...' : 'Upload QR Code Image'}
              </div>
              <p style={{ fontSize: '0.8rem', color: '#64748b', margin: 0 }}>
                Select a photo of the medicine box QR code to verify
              </p>
            </label>
          </div>
          {uploadError && (
            <div
              style={{
                marginTop: '12px',
                padding: '10px 14px',
                borderRadius: '8px',
                background: '#fef2f2',
                border: '1px solid #fecaca',
                color: '#991b1b',
                fontSize: '0.82rem',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <AlertCircle style={{ width: '16px', height: '16px', flexShrink: 0 }} />
              <span>{uploadError}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
