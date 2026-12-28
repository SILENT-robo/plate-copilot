import React, { useEffect, useRef, useState } from "react";
import { AccessibleSheet } from "./AccessibleSheet.jsx";
import {
  AlertIcon,
  CameraIcon,
  RefreshIcon,
  ShieldAlertIcon,
  SparklesIcon,
  StopIcon,
  VideoIcon,
  VolumeIcon
} from "./Icons.jsx";
import { preparePhotoForUpload } from "../lib/imageResize.js";
import { identifyGymMachine, generateMachineDemoVideo } from "../lib/machineClient.js";
import "../tabs/WorkoutTab.css";

const CATEGORY_LABELS = {
  machines: "Machine",
  cables: "Cable",
  free_weights: "Free Weights",
  cardio: "Cardio",
  benches_racks: "Bench / Rack",
  bodyweight: "Bodyweight",
  other: "Equipment"
};

function formatCategory(category) {
  return CATEGORY_LABELS[category] || "Equipment";
}

function base64ToBlobUrl(base64, mimeType = "video/mp4") {
  const binary = globalThis.atob(base64);
  const length = binary.length;
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

function toUploadFile(prepared, originalFile) {
  const blob = prepared?.blob || originalFile;
  const filename = prepared?.filename || originalFile?.name || "machine.jpg";
  if (typeof File === "function" && !(blob instanceof File)) {
    try {
      return new File([blob], filename, { type: blob?.type || "image/jpeg" });
    } catch {
      return blob;
    }
  }
  return blob;
}

function formatVideoErrorMessage(err) {
  const code = err?.code || "";
  if (code === "VIDEO_FILTERED") {
    return "The video safety filter skipped this clip. Try a clearer photo focused only on the machine, or follow the written steps above.";
  }
  if (code === "VIDEO_NOT_CONFIGURED") {
    return "AI demo video generation isn't enabled on this server yet. Your written guide and audio steps are ready to use above.";
  }
  if (code === "TIMEOUT") {
    return "Video generation took longer than expected. You can retry the video or follow the written guide above.";
  }
  return err?.message || "Could not generate the demo video right now. Your written guide and audio steps are still available above.";
}

export function MachineVideoModal({ isOpen, deviceId, onClose }) {
  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);
  const uploadFileRef = useRef(null);
  const identifyAbortRef = useRef(null);
  const videoAbortRef = useRef(null);
  const audioRef = useRef(null);
  const elapsedTimerRef = useRef(null);

  const [previewUrl, setPreviewUrl] = useState(null);
  const [identifying, setIdentifying] = useState(false);
  const [identifyError, setIdentifyError] = useState("");
  const [result, setResult] = useState(null);

  const [isSpeaking, setIsSpeaking] = useState(false);

  const [videoLoading, setVideoLoading] = useState(false);
  const [videoStageMessage, setVideoStageMessage] = useState("");
  const [videoElapsedSec, setVideoElapsedSec] = useState(0);
  const [videoUrl, setVideoUrl] = useState(null);
  const [videoError, setVideoError] = useState("");

  function stopAudioPlayback() {
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      } catch {
        // Ignore media element errors
      }
      audioRef.current = null;
    }
    if (typeof window !== "undefined" && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore speech synthesis errors
      }
    }
    setIsSpeaking(false);
  }

  function clearElapsedTimer() {
    if (elapsedTimerRef.current) {
      clearInterval(elapsedTimerRef.current);
      elapsedTimerRef.current = null;
    }
  }

  function abortInFlight() {
    if (identifyAbortRef.current) {
      identifyAbortRef.current.abort();
      identifyAbortRef.current = null;
    }
    if (videoAbortRef.current) {
      videoAbortRef.current.abort();
      videoAbortRef.current = null;
    }
    clearElapsedTimer();
  }

  function resetAllState() {
    abortInFlight();
    stopAudioPlayback();
    uploadFileRef.current = null;
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setVideoUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setIdentifying(false);
    setIdentifyError("");
    setResult(null);
    setVideoLoading(false);
    setVideoStageMessage("");
    setVideoElapsedSec(0);
    setVideoError("");
    if (cameraInputRef.current) cameraInputRef.current.value = "";
    if (galleryInputRef.current) galleryInputRef.current.value = "";
  }

  useEffect(() => {
    if (!isOpen) {
      resetAllState();
    }
  }, [isOpen]);

  useEffect(() => {
    return () => {
      abortInFlight();
      stopAudioPlayback();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  function handleClose() {
    resetAllState();
    onClose?.();
  }

  async function handleFileSelected(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    abortInFlight();
    stopAudioPlayback();
    setIdentifyError("");
    setResult(null);
    setVideoError("");
    setVideoLoading(false);
    setVideoStageMessage("");
    setVideoElapsedSec(0);
    setVideoUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });

    setIdentifying(true);

    let uploadFile = file;
    try {
      const prepared = await preparePhotoForUpload(file);
      uploadFile = toUploadFile(prepared, file);
    } catch {
      uploadFile = file;
    }

    uploadFileRef.current = uploadFile;
    const nextPreview = URL.createObjectURL(uploadFile);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return nextPreview;
    });

    const controller = new AbortController();
    identifyAbortRef.current = controller;

    try {
      const data = await identifyGymMachine({
        file: uploadFile,
        includeAudio: true,
        deviceId,
        signal: controller.signal
      });
      if (controller.signal.aborted) return;
      setResult(data);
    } catch (err) {
      if (err?.name === "AbortError" || controller.signal.aborted) return;
      setIdentifyError(err?.message || "Could not identify this machine. Please try another photo.");
    } finally {
      if (identifyAbortRef.current === controller) {
        identifyAbortRef.current = null;
      }
      if (!controller.signal.aborted) {
        setIdentifying(false);
      }
    }
  }

  function speakWithBrowser(text) {
    if (typeof window === "undefined" || !window.speechSynthesis || !text) {
      setIsSpeaking(false);
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 0.98;
      utterance.onend = () => setIsSpeaking(false);
      utterance.onerror = () => setIsSpeaking(false);
      setIsSpeaking(true);
      window.speechSynthesis.speak(utterance);
    } catch {
      setIsSpeaking(false);
    }
  }

  function handleToggleListen() {
    if (isSpeaking) {
      stopAudioPlayback();
      return;
    }
    if (!result) return;

    const spokenText =
      result.spokenSummary ||
      [
        result.name,
        ...(Array.isArray(result.setupSteps) ? result.setupSteps : []),
        ...(Array.isArray(result.howToSteps) ? result.howToSteps : [])
      ]
        .filter(Boolean)
        .join(". ");

    if (result.voiceSource === "gemini-tts" && result.audioBase64) {
      try {
        const mime = result.audioMimeType || "audio/wav";
        const audio = new Audio(`data:${mime};base64,${result.audioBase64}`);
        audioRef.current = audio;
        audio.onended = () => {
          audioRef.current = null;
          setIsSpeaking(false);
        };
        audio.onerror = () => {
          audioRef.current = null;
          speakWithBrowser(spokenText);
        };
        setIsSpeaking(true);
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === "function") {
          playPromise.catch(() => {
            audioRef.current = null;
            speakWithBrowser(spokenText);
          });
        }
        return;
      } catch {
        audioRef.current = null;
      }
    }

    speakWithBrowser(spokenText);
  }

  async function handleGenerateVideo() {
    if (!result?.isMachine || !uploadFileRef.current || videoLoading) return;

    if (videoAbortRef.current) {
      videoAbortRef.current.abort();
    }
    clearElapsedTimer();
    setVideoError("");
    setVideoUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setVideoLoading(true);
    setVideoElapsedSec(0);
    setVideoStageMessage("Preparing your machine demo video...");

    const startedAt = Date.now();
    elapsedTimerRef.current = setInterval(() => {
      setVideoElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);

    const controller = new AbortController();
    videoAbortRef.current = controller;

    try {
      const data = await generateMachineDemoVideo({
        file: uploadFileRef.current,
        machineName: result.name,
        howToSteps: result.howToSteps,
        deviceId,
        signal: controller.signal,
        onStage: (stage) => {
          if (stage?.message) {
            setVideoStageMessage(stage.message);
          }
        }
      });
      if (controller.signal.aborted) return;

      if (!data?.videoBase64) {
        setVideoError("The demo video finished without playable data. Please try again.");
        return;
      }
      const nextUrl = base64ToBlobUrl(data.videoBase64, data.mimeType || "video/mp4");
      setVideoUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });
    } catch (err) {
      if (err?.name === "AbortError" || controller.signal.aborted) return;
      setVideoError(formatVideoErrorMessage(err));
    } finally {
      clearElapsedTimer();
      if (videoAbortRef.current === controller) {
        videoAbortRef.current = null;
      }
      if (!controller.signal.aborted) {
        setVideoLoading(false);
      }
    }
  }

  function handleCancelVideo() {
    if (videoAbortRef.current) {
      videoAbortRef.current.abort();
      videoAbortRef.current = null;
    }
    clearElapsedTimer();
    setVideoLoading(false);
    setVideoStageMessage("");
    setVideoElapsedSec(0);
  }

  return (
    <AccessibleSheet
      isOpen={isOpen}
      onClose={handleClose}
      title="Gym Machine Guide"
      subtitle="Snap any machine for setup steps & AI demo video"
    >
      <div className="wk-stack">
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          onChange={handleFileSelected}
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          className="sr-only"
          onChange={handleFileSelected}
        />

        {!previewUrl && !identifying && !result ? (
          <div className="mv-upload-box">
            <div className="mv-upload-icon" aria-hidden="true">
              <CameraIcon size={28} />
            </div>
            <p className="mv-upload-title">Point at a gym machine</p>
            <p className="wk-muted" style={{ margin: 0, maxWidth: 280 }}>
              Center one machine or cable station in good lighting for accurate setup cues and a 6-second AI form demo.
            </p>
            <div className="mv-upload-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => cameraInputRef.current?.click()}
              >
                <CameraIcon size={18} />
                Take Photo
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => galleryInputRef.current?.click()}
              >
                Upload Photo
              </button>
            </div>
          </div>
        ) : null}

        {previewUrl ? (
          <div className="mv-preview-wrap">
            <img src={previewUrl} alt="Selected gym machine" className="mv-preview-img" />
            {!identifying ? (
              <button
                type="button"
                className="mv-retake-btn"
                onClick={resetAllState}
              >
                <RefreshIcon size={15} />
                Change photo
              </button>
            ) : null}
          </div>
        ) : null}

        {identifying ? (
          <div className="mv-status-card" role="status" aria-live="polite">
            <span className="mv-spinner" aria-hidden="true" />
            <div>
              <div style={{ fontWeight: 700, fontSize: "0.9375rem" }}>Identifying machine...</div>
              <div className="wk-muted">Reading setup details & safety tips</div>
            </div>
          </div>
        ) : null}

        {identifyError ? (
          <div className="mv-alert mv-alert-danger" role="alert">
            <AlertIcon size={18} />
            <div className="mv-alert-body">
              <div>{identifyError}</div>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ alignSelf: "flex-start", marginTop: 8 }}
                onClick={resetAllState}
              >
                Try another photo
              </button>
            </div>
          </div>
        ) : null}

        {result && result.isMachine === false ? (
          <div className="mv-alert mv-alert-amber" role="status">
            <AlertIcon size={18} />
            <div className="mv-alert-body">
              <div style={{ fontWeight: 700 }}>No gym machine detected</div>
              <div style={{ marginTop: 2 }}>
                {result.spokenSummary ||
                  "Try a clearer photo centered on a single piece of equipment."}
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ alignSelf: "flex-start", marginTop: 8 }}
                onClick={resetAllState}
              >
                Try another photo
              </button>
            </div>
          </div>
        ) : null}

        {result && result.isMachine === true ? (
          <div className="mv-guide-card">
            <div className="mv-guide-head">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="wk-row wk-wrap" style={{ marginBottom: 4 }}>
                  <span className="wk-chip wk-chip-accent">{formatCategory(result.category)}</span>
                  {result.met ? (
                    <span className="wk-chip num">~{result.met} MET</span>
                  ) : null}
                </div>
                <h3 className="mv-guide-title">{result.name}</h3>
                {result.recommendedSetsReps ? (
                  <div className="mv-sets-note">
                    Recommended: <strong>{result.recommendedSetsReps}</strong>
                  </div>
                ) : null}
              </div>

              <button
                type="button"
                className={`mv-listen-btn${isSpeaking ? " mv-listen-btn-active" : ""}`}
                onClick={handleToggleListen}
                aria-label={isSpeaking ? "Stop audio guide" : "Listen to audio guide"}
              >
                {isSpeaking ? <StopIcon size={16} /> : <VolumeIcon size={16} />}
                <span>{isSpeaking ? "Stop" : "Listen"}</span>
              </button>
            </div>

            {Array.isArray(result.targetMuscles) && result.targetMuscles.length > 0 ? (
              <div className="wk-chip-list" aria-label="Target muscles">
                {result.targetMuscles.map((muscle) => (
                  <span key={muscle} className="wk-chip wk-chip-green">
                    {muscle}
                  </span>
                ))}
              </div>
            ) : null}

            {Array.isArray(result.setupSteps) && result.setupSteps.length > 0 ? (
              <div className="mv-steps-block">
                <h4 className="mv-steps-title">Setup Steps</h4>
                <ol className="mv-steps-list">
                  {result.setupSteps.map((step, idx) => (
                    <li key={`setup-${idx}`}>{step}</li>
                  ))}
                </ol>
              </div>
            ) : null}

            {Array.isArray(result.howToSteps) && result.howToSteps.length > 0 ? (
              <div className="mv-steps-block">
                <h4 className="mv-steps-title">How to Use</h4>
                <ol className="mv-steps-list">
                  {result.howToSteps.map((step, idx) => (
                    <li key={`howto-${idx}`}>{step}</li>
                  ))}
                </ol>
              </div>
            ) : null}

            {Array.isArray(result.safetyTips) && result.safetyTips.length > 0 ? (
              <div className="mv-safety-box">
                <div className="mv-safety-head">
                  <ShieldAlertIcon size={16} />
                  <span>Safety Tips</span>
                </div>
                <ul className="mv-safety-list">
                  {result.safetyTips.map((tip, idx) => (
                    <li key={`safe-${idx}`}>{tip}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {/* AI Demo Video Section */}
            <div className="mv-video-section">
              {videoUrl ? (
                <div className="mv-video-player-wrap">
                  <div className="mv-video-badge-row">
                    <span className="wk-chip wk-chip-accent">
                      <SparklesIcon size={13} />
                      AI-generated demo (6s)
                    </span>
                  </div>
                  <video
                    src={videoUrl}
                    controls
                    autoPlay
                    loop
                    muted
                    playsInline
                    style={{ width: "100%", borderRadius: 12, background: "#000" }}
                  />
                  <p className="mv-video-disclaimer">
                    Estimates &amp; visual guide only — start with light weight.
                  </p>
                </div>
              ) : null}

              {videoLoading ? (
                <div className="mv-video-progress" role="status" aria-live="polite">
                  <div className="wk-row" style={{ flex: 1, minWidth: 0 }}>
                    <span className="mv-spinner" aria-hidden="true" />
                    <div style={{ minWidth: 0 }}>
                      <div className="mv-stage-text">
                        {videoStageMessage || "Generating AI demo video..."}
                      </div>
                      <div className="wk-muted num">
                        Elapsed: {videoElapsedSec}s · Takes ~30–60s
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={handleCancelVideo}
                    style={{ flexShrink: 0 }}
                  >
                    Cancel
                  </button>
                </div>
              ) : null}

              {videoError && !videoLoading ? (
                <div className="mv-alert mv-alert-amber" role="alert">
                  <AlertIcon size={18} />
                  <div className="mv-alert-body">
                    <div>{videoError}</div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ alignSelf: "flex-start", marginTop: 8 }}
                      onClick={handleGenerateVideo}
                    >
                      <RefreshIcon size={15} />
                      Retry Video
                    </button>
                  </div>
                </div>
              ) : null}

              {!videoLoading && !videoUrl && !videoError ? (
                <div className="mv-video-cta-wrap">
                  <button
                    type="button"
                    className="btn btn-primary mv-video-cta-btn"
                    onClick={handleGenerateVideo}
                  >
                    <VideoIcon size={18} />
                    Generate AI Demo Video (6s)
                  </button>
                  <span className="wk-muted" style={{ textAlign: "center" }}>
                    Takes ~30–60 seconds via Vertex AI Veo.
                  </span>
                </div>
              ) : null}
            </div>

            <button
              type="button"
              className="btn btn-secondary"
              style={{ width: "100%" }}
              onClick={resetAllState}
            >
              Scan another machine
            </button>
          </div>
        ) : null}
      </div>
    </AccessibleSheet>
  );
}
