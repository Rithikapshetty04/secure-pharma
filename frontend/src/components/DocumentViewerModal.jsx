import React, { useState, useEffect } from 'react';

export default function DocumentViewerModal({ documentPath, licenseId, onClose }) {
  const [blobUrl, setBlobUrl] = useState(null);
  const [contentType, setContentType] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [imgError, setImgError] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);

  const token = localStorage.getItem('securepharma_token');
  const targetId = licenseId || (documentPath ? documentPath.split(/[\\/]/).pop() : '');

  useEffect(() => {
    if (!targetId) {
      setLoading(false);
      setError('No document reference available.');
      return;
    }

    let isMounted = true;
    let createdUrl = null;

    const fetchDocument = async () => {
      setLoading(true);
      setError('');
      setImgError(false);
      setZoom(1);
      setRotation(0);

      try {
        const url = `/api/licenses/${encodeURIComponent(targetId)}/document`;
        const res = await fetch(url, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });

        if (!res.ok) {
          let message = 'Access forbidden or document not found.';
          try {
            const errJson = await res.json();
            if (errJson?.message) message = errJson.message;
          } catch {
            // Keep default message
          }
          throw new Error(message);
        }

        const blob = await res.blob();
        const detectedType = res.headers.get('Content-Type') || blob.type || '';
        if (isMounted) {
          createdUrl = URL.createObjectURL(blob);
          setBlobUrl(createdUrl);
          setContentType(detectedType);
          setLoading(false);
        }
      } catch (err) {
        if (isMounted) {
          setError(err.message || 'Document preview unavailable.');
          setLoading(false);
        }
      }
    };

    fetchDocument();

    return () => {
      isMounted = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [targetId, token]);

  if (!documentPath && !licenseId) return null;

  const isPdf = contentType
    ? contentType.toLowerCase().includes('pdf')
    : Boolean(documentPath && documentPath.toLowerCase().endsWith('.pdf'));

  const isImage = contentType
    ? contentType.toLowerCase().includes('image')
    : Boolean(documentPath && /\.(png|jpe?g|webp)$/i.test(documentPath));

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-content"
        style={{
          maxWidth: '880px',
          height: '82vh',
          display: 'flex',
          flexDirection: 'column',
          padding: '24px',
          background: '#ffffff',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            marginBottom: '16px',
            borderBottom: '1px solid var(--border-subtle)',
            paddingBottom: '12px',
            flexWrap: 'wrap',
          }}
        >
          <div>
            <h3 style={{ fontSize: '1.2rem', margin: 0, color: '#1e3a8a' }}>
              📜 Regulatory License Certificate
            </h3>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)', fontFamily: 'var(--font-mono)' }}>
              {documentPath || `License #${licenseId}`} (Protected Regulatory Document)
            </span>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {blobUrl && isImage && !imgError && (
              <>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  className="btn btn-outline btn-sm"
                  title="Zoom out"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                  className="btn btn-outline btn-sm"
                  title="Zoom in"
                >
                  +
                </button>
                <button
                  type="button"
                  onClick={() => setRotation((r) => (r + 90) % 360)}
                  className="btn btn-outline btn-sm"
                  title="Rotate 90°"
                >
                  ↻
                </button>
              </>
            )}
            {blobUrl && (
              <a
                href={blobUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-outline btn-sm"
              >
                Open in New Window ↗
              </a>
            )}
            <button type="button" onClick={onClose} className="btn btn-outline btn-sm">
              ✕
            </button>
          </div>
        </div>

        <div
          style={{
            flex: 1,
            overflow: 'auto',
            background: '#0f172a',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid #334155',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '12px',
          }}
        >
          {loading ? (
            <div style={{ color: '#cbd5e1', textAlign: 'center', padding: '20px' }}>
              Streaming protected regulatory document...
            </div>
          ) : error ? (
            <div style={{ color: '#fca5a5', textAlign: 'center', padding: '20px' }}>
              🔒 {error}
            </div>
          ) : isPdf ? (
            <iframe
              src={blobUrl}
              title="License PDF"
              style={{ width: '100%', height: '100%', border: 'none', background: '#ffffff', borderRadius: '6px' }}
            />
          ) : isImage && !imgError ? (
            <img
              src={blobUrl}
              alt="License Document"
              onError={() => setImgError(true)}
              style={{
                maxWidth: zoom === 1 ? '100%' : 'none',
                maxHeight: zoom === 1 ? '100%' : 'none',
                transform: `scale(${zoom}) rotate(${rotation}deg)`,
                transformOrigin: 'center center',
                transition: 'transform 0.15s ease',
                objectFit: 'contain',
                borderRadius: '6px',
              }}
            />
          ) : (
            <div style={{ color: '#cbd5e1', textAlign: 'center', padding: '20px' }}>
              Document preview unavailable. Click "Open in New Window" above.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
