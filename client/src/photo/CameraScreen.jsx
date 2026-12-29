import React, { useCallback, useEffect, useRef, useState } from "react";
import { formatUserErrorMessage } from "../lib/errorMessages.js";
import { FREE_GEMINI_CAMERA_PRIVACY_TEXT } from "../lib/healthClient.js";
import {
  MEAL_TYPE_OPTIONS,
  formatMealHeaderLabel,
  isWrongFileError
} from "./checkLogLogic.js";
import { formatMealTypeLabel } from "./labelBoxes.js";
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

export function CameraScreen({
  mealType = "dinner",
  targetDayKey = "",
  todayKey = "",
  onChangeMealType,
  onSelectFile,
  onTypeInstead,
  onCancel,
  errorMessage,
  isWrongFile = false,
  backupConfigured = false,
  freeGeminiConfigured,
  onChooseAnother
}) {
  const showFreeGeminiPrivacy =
    typeof freeGeminiConfigured === "boolean"
      ? freeGeminiConfigured
      : Boolean(backupConfigured);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);
  const fallbackHeadingRef = useRef(null);
  const isMountedRef = useRef(true);

  const [streamStatus, setStreamStatus] = useState("starting"); // "starting" | "live" | "fallback"
  const [capturing, setCapturing] = useState(false);
  const [localMealType, setLocalMealType] = useState(mealType || "dinner");
  const [mealPickerOpen, setMealPickerOpen] = useState(false);

  useEffect(() => {
    setLocalMealType(mealType || "dinner");
  }, [mealType]);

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
    onSelectFile?.(file, localMealType);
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
          onSelectFile?.(file, localMealType);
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
    if (galleryInputRef.current) {
      galleryInputRef.current.value = "";
    }
    galleryInputRef.current?.click();
  };

  const handleChooseAnother = () => {
    if (cameraInputRef.current) {
      cameraInputRef.current.value = "";
    }
    if (galleryInputRef.current) {
      galleryInputRef.current.value = "";
    }
    if (typeof onChooseAnother === "function") {
      onChooseAnother();
    }
    galleryInputRef.current?.click();
  };

  const handleClose = () => {
    releaseStream();
    onCancel?.();
  };

  const handleTypeInstead = () => {
    releaseStream();
    onTypeInstead?.({
      mealType: localMealType,
      dayKey: targetDayKey || todayKey
    });
  };

  const handlePickMeal = (slot) => {
    setLocalMealType(slot);
    setMealPickerOpen(false);
    onChangeMealType?.(slot);
  };

  const headerLabel = formatMealHeaderLabel(localMealType, targetDayKey, todayKey);
  const safeErrorMessage = errorMessage
    ? formatUserErrorMessage(errorMessage, "Could not use that photo. Please try again.")
    : "";
  const showChooseAnother = Boolean(isWrongFile || isWrongFileError(errorMessage));

  return (
    <div className="pc-camera-screen">
      <div className="pc-camera-viewport">
        <div className="pc-camera-meal-bar">
          <button
            type="button"
            className="pc-camera-meal-btn"
            aria-expanded={mealPickerOpen}
            aria-label={`Meal: ${headerLabel}. Tap to change meal`}
            onClick={() => setMealPickerOpen((prev) => !prev)}
          >
            <span>{headerLabel}</span>
            <span aria-hidden="true">{mealPickerOpen ? "▴" : "▾"}</span>
          </button>
          {mealPickerOpen ? (
            <div className="pc-camera-meal-picker" role="group" aria-label="Choose meal">
              {MEAL_TYPE_OPTIONS.map((slot) => {
                const active = slot === localMealType;
                return (
                  <button
                    key={slot}
                    type="button"
                    aria-pressed={active}
                    className={`pc-camera-meal-option${active ? " pc-camera-meal-option--active" : ""}`}
                    onClick={() => handlePickMeal(slot)}
                  >
                    {formatMealTypeLabel(slot)}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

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
              Live camera preview isn’t available here. Tap the shutter below to open your camera, or pick from Gallery.
            </p>
          </div>
        )}

        {safeErrorMessage && (
          <div className="pc-camera-error-banner" role="alert">
            <span>{safeErrorMessage}</span>
            {showChooseAnother ? (
              <button
                type="button"
                className="pc-camera-choose-another-btn"
                onClick={handleChooseAnother}
              >
                Choose another
              </button>
            ) : null}
          </div>
        )}
      </div>

      <div className="pc-camera-controls">
        <div className="pc-camera-controls-row">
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

        <button
          type="button"
          className="pc-camera-type-instead"
          onClick={handleTypeInstead}
        >
          Type it instead
        </button>

        {showFreeGeminiPrivacy ? (
          <p className="pc-camera-privacy-note">{FREE_GEMINI_CAMERA_PRIVACY_TEXT}</p>
        ) : null}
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
