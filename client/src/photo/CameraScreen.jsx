import React, { useCallback, useEffect, useRef, useState } from "react";
import "./photo.css";

function stopMediaStream(stream) {
  if (!stream) return;
  const tracks = typeof stream.getTracks === "function" ? stream.getTracks() : [];
  for (const track of tracks) {
    try {
      track.stop();
    } catch {
      // Ignore already-stopped track errors.
    }
  }
}

export function CameraScreen({ onSelectFile, onCancel, errorMessage }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);
  const fallbackHeadingRef = useRef(null);
  const isMountedRef = useRef(true);

  const [streamStatus, setStreamStatus] = useState("starting"); // "starting" | "live" | "fallback"
  const [capturing, setCapturing] = useState(false);

  useEffect(() => {
    if (streamStatus === "fallback") {
      fallbackHeadingRef.current?.focus();
    }
  }, [streamStatus]);

  const releaseStream = useCallback(() => {
    const active = streamRef.current;
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    stopMediaStream(active);
  }, []);

  useEffect(() => {
    isMountedRef.current = true;

    const canUseCamera =
      typeof navigator !== "undefined" &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === "function";

    if (!canUseCamera) {
      setStreamStatus("fallback");
      return () => {
        isMountedRef.current = false;
        releaseStream();
      };
    }

    let cancelled = false;

    navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1600 },
          height: { ideal: 1200 }
        },
        audio: false
      })
      .then((stream) => {
        if (cancelled || !isMountedRef.current) {
          stopMediaStream(stream);
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          const playPromise = videoRef.current.play?.();
          if (playPromise && typeof playPromise.catch === "function") {
            playPromise.catch(() => {});
          }
        }
        setStreamStatus("live");
      })
      .catch(() => {
        if (!cancelled && isMountedRef.current) {
          setStreamStatus("fallback");
        }
      });

    return () => {
      cancelled = true;
      isMountedRef.current = false;
      releaseStream();
    };
  }, [releaseStream]);

  const handleFileChange = (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    releaseStream();
    onSelectFile?.(file);
  };

  const handleShutter = () => {
    if (capturing) return;

    const video = videoRef.current;
    const isLiveReady =
      streamStatus === "live" &&
      video &&
      video.videoWidth > 0 &&
      video.videoHeight > 0;

    if (!isLiveReady) {
      cameraInputRef.current?.click();
      return;
    }

    setCapturing(true);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        releaseStream();
        setCapturing(false);
        cameraInputRef.current?.click();
        return;
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      // Stop camera stream tracks immediately upon capture.
      releaseStream();

      canvas.toBlob(
        (blob) => {
          if (!isMountedRef.current) return;
          setCapturing(false);
          if (!blob) {
            cameraInputRef.current?.click();
            return;
          }
          const file =
            typeof File === "function"
              ? new File([blob], "plate.jpg", { type: "image/jpeg" })
              : blob;
          onSelectFile?.(file);
        },
        "image/jpeg",
        0.9
      );
    } catch {
      releaseStream();
      setCapturing(false);
      cameraInputRef.current?.click();
    }
  };

  const handleOpenGallery = () => {
    galleryInputRef.current?.click();
  };

  const handleClose = () => {
    releaseStream();
    onCancel?.();
  };

  return (
    <div className="pc-camera-screen">
      <div className="pc-camera-viewport">
        <video
          ref={videoRef}
          className="pc-camera-video"
          autoPlay
          playsInline
          muted
          style={{ display: streamStatus === "live" ? "block" : "none" }}
        />

        {streamStatus === "fallback" && (
          <div className="pc-camera-fallback">
            <h1
              ref={fallbackHeadingRef}
              tabIndex={-1}
              className="pc-camera-fallback-title"
            >
              Take a photo of your plate
            </h1>
            <p className="pc-camera-fallback-copy">
              Live camera preview isn&apos;t available here. Tap the shutter below to open your camera, or pick from Gallery.
            </p>
          </div>
        )}

        {errorMessage && (
          <div className="pc-camera-error-banner" role="alert">
            {errorMessage}
          </div>
        )}
      </div>

      <div className="pc-camera-controls">
        <button
          type="button"
          className="pc-camera-side-btn"
          onClick={handleOpenGallery}
        >
          Gallery
        </button>

        <button
          type="button"
          className="pc-camera-shutter-ring"
          aria-label="Take the photo"
          disabled={capturing}
          onClick={handleShutter}
        >
          <span className="pc-camera-shutter-disc" aria-hidden="true" />
        </button>

        <button
          type="button"
          className="pc-camera-side-btn pc-camera-side-btn--right"
          onClick={handleClose}
        >
          Close
        </button>
      </div>

      <input
        ref={cameraInputRef}
        className="pc-hidden-file-input"
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileChange}
        aria-hidden="true"
        tabIndex={-1}
      />
      <input
        ref={galleryInputRef}
        className="pc-hidden-file-input"
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        aria-hidden="true"
        tabIndex={-1}
      />
    </div>
  );
}
