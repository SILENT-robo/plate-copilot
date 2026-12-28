import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  ButtonRow,
  Disclaimer,
  ScreenFrame,
  TopBar,
} from "../ui/index.js";
import { formatNumberUnit } from "../lib/dishFormat.js";
import { preparePhotoForUpload } from "../lib/imageResize.js";
import {
  generateMachineDemoVideo,
  identifyGymMachine,
} from "../lib/machineClient.js";
import {
  buildMachineNote,
  buildMachineSpokenText,
  buildMachineSteps,
  formatVideoError,
} from "./gymLogic.js";
import "./gym.css";

function base64ToBlobUrl(base64, mimeType = "video/mp4") {
  const binary = globalThis.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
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

export function MachineScreen({
  deviceId,
  onBack,
}) {
  const fileInputRef = useRef(null);
  const uploadFileRef = useRef(null);
  const identifyAbortRef = useRef(null);
  const videoAbortRef = useRef(null);
  const ttsAbortRef = useRef(null);
  const audioRef = useRef(null);
  const audioUrlRef = useRef(null);
  const previewUrlRef = useRef(null);
  const videoUrlRef = useRef(null);
  const elapsedTimerRef = useRef(null);

  const [previewUrl, setPreviewUrl] = useState(null);
  const [identifying, setIdentifying] = useState(false);
  const [identifyError, setIdentifyError] = useState("");
  const [result, setResult] = useState(null);

  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);

  const [videoLoading, setVideoLoading] = useState(false);
  const [videoStageMessage, setVideoStageMessage] = useState("");
  const [videoElapsedSec, setVideoElapsedSec] = useState(0);
  const [videoUrl, setVideoUrl] = useState(null);
  const [videoError, setVideoError] = useState("");

  function revokePreviewUrl() {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  }

  function revokeVideoUrl() {
    if (videoUrlRef.current) {
      URL.revokeObjectURL(videoUrlRef.current);
      videoUrlRef.current = null;
    }
  }

  function revokeAudioUrl() {
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
  }

  function clearElapsedTimer() {
    if (elapsedTimerRef.current) {
      clearInterval(elapsedTimerRef.current);
      elapsedTimerRef.current = null;
    }
  }

  function stopAudio() {
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      } catch {
        // Ignore media element errors
      }
      audioRef.current = null;
    }
    revokeAudioUrl();
    if (typeof window !== "undefined" && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore speech synthesis errors
      }
    }
    setIsSpeaking(false);
    setIsLoadingAudio(false);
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
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    clearElapsedTimer();
  }

  useEffect(() => {
    return () => {
      abortInFlight();
      stopAudio();
      revokePreviewUrl();
      revokeVideoUrl();
      uploadFileRef.current = null;
    };
  }, []);

  const steps = useMemo(() => buildMachineSteps(result), [result]);
  const note = useMemo(() => buildMachineNote(result), [result]);

  const title =
    result && result.isMachine === true && result.name
      ? result.name
      : "Machine help";

  function openPicker() {
    if (identifying) return;
    fileInputRef.current?.click();
  }

  async function handleFileSelected(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    abortInFlight();
    stopAudio();
    revokeVideoUrl();
    setVideoUrl(null);
    setVideoError("");
    setVideoLoading(false);
    setVideoStageMessage("");
    setVideoElapsedSec(0);
    setIdentifyError("");
    setResult(null);
    setIdentifying(true);

    let uploadFile = file;
    try {
      const prepared = await preparePhotoForUpload(file);
      uploadFile = toUploadFile(prepared, file);
    } catch {
      uploadFile = file;
    }

    uploadFileRef.current = uploadFile;
    const nextUrl = URL.createObjectURL(uploadFile);
    revokePreviewUrl();
    previewUrlRef.current = nextUrl;
    setPreviewUrl(nextUrl);

    const controller = new AbortController();
    identifyAbortRef.current = controller;

    try {
      const data = await identifyGymMachine({
        file: uploadFile,
        includeAudio: true,
        deviceId,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setResult(data);
    } catch (err) {
      if (err?.name === "AbortError" || controller.signal.aborted) return;
      setIdentifyError(
        err?.message || "Could not identify this machine. Try another photo."
      );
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
    if (
      typeof window === "undefined" ||
      !window.speechSynthesis ||
      typeof SpeechSynthesisUtterance === "undefined" ||
      !text
    ) {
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

  function playBase64Audio(audioBase64, audioMimeType, fallbackText) {
    try {
      const url = base64ToBlobUrl(audioBase64, audioMimeType || "audio/wav");
      revokeAudioUrl();
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => {
        audioRef.current = null;
        revokeAudioUrl();
        setIsSpeaking(false);
      };
      audio.onerror = () => {
        audioRef.current = null;
        revokeAudioUrl();
        speakWithBrowser(fallbackText);
      };
      setIsSpeaking(true);
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {
          audioRef.current = null;
          revokeAudioUrl();
          speakWithBrowser(fallbackText);
        });
      }
    } catch {
      speakWithBrowser(fallbackText);
    }
  }

  async function handleToggleReadAloud() {
    if (isSpeaking || isLoadingAudio) {
      stopAudio();
      return;
    }
    if (!result || result.isMachine !== true) return;

    const spokenText = buildMachineSpokenText(result);
    if (result.voiceSource === "gemini-tts" && result.audioBase64) {
      playBase64Audio(result.audioBase64, result.audioMimeType, spokenText);
      return;
    }

    if (uploadFileRef.current) {
      const controller = new AbortController();
      ttsAbortRef.current = controller;
      setIsLoadingAudio(true);
      try {
        const audioData = await identifyGymMachine({
          file: uploadFileRef.current,
          includeAudio: true,
          deviceId,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setIsLoadingAudio(false);
        if (audioData?.voiceSource === "gemini-tts" && audioData.audioBase64) {
          setResult((prev) =>
            prev
              ? {
                  ...prev,
                  voiceSource: audioData.voiceSource,
                  audioBase64: audioData.audioBase64,
                  audioMimeType: audioData.audioMimeType,
                }
              : prev
          );
          playBase64Audio(
            audioData.audioBase64,
            audioData.audioMimeType,
            spokenText
          );
          return;
        }
      } catch {
        if (controller.signal.aborted) return;
        setIsLoadingAudio(false);
      } finally {
        if (ttsAbortRef.current === controller) {
          ttsAbortRef.current = null;
        }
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
    revokeVideoUrl();
    setVideoUrl(null);
    setVideoError("");
    setVideoLoading(true);
    setVideoElapsedSec(0);
    setVideoStageMessage("Preparing your demo video…");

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
        },
      });
      if (controller.signal.aborted) return;

      if (!data?.videoBase64) {
        setVideoError(
          "The demo video finished without playable data. Try again or follow the steps above."
        );
        return;
      }
      const nextVideoUrl = base64ToBlobUrl(
        data.videoBase64,
        data.mimeType || "video/mp4"
      );
      revokeVideoUrl();
      videoUrlRef.current = nextVideoUrl;
      setVideoUrl(nextVideoUrl);
    } catch (err) {
      if (err?.name === "AbortError" || controller.signal.aborted) return;
      setVideoError(formatVideoError(err));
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

  const hasIdentifiedMachine = Boolean(result && result.isMachine === true);

  return (
    <ScreenFrame screenKey="machine">
      <TopBar
        onBack={onBack}
        backLabel="Back"
        left={
          <h1
            className="pc-gym-topbar-h1"
            data-screen-heading
            tabIndex={-1}
          >
            {title}
          </h1>
        }
      />

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="pc-gym-sr-only"
        onChange={handleFileSelected}
      />

      <div className="pc-gym-body">
        {videoUrl ? (
          <div className="pc-gym-video-wrap">
            <video
              src={videoUrl}
              controls
              autoPlay
              loop
              muted
              playsInline
              className="pc-gym-video"
            />
            <button
              type="button"
              className="pc-gym-inline-link"
              onClick={openPicker}
              style={{ alignSelf: "flex-start" }}
            >
              Photograph another machine
            </button>
          </div>
        ) : (
          <button
            type="button"
            className={`pc-gym-photo-slot${previewUrl ? " pc-gym-photo-slot--filled" : ""}`}
            onClick={openPicker}
            disabled={identifying}
            aria-label={
              previewUrl
                ? "Change photo of the machine"
                : "Photograph a gym machine"
            }
          >
            {previewUrl ? (
              <img
                src={previewUrl}
                alt="Your photo of the machine"
                className="pc-gym-photo-img"
              />
            ) : (
              <span className="pc-gym-photo-label">
                Your photo of the machine
              </span>
            )}
          </button>
        )}

        {!previewUrl && !identifying && !result ? (
          <p className="pc-gym-note">
            Take one photo centered on the machine. It stays in memory only and
            is never saved.
          </p>
        ) : null}

        {identifying ? (
          <div className="pc-gym-progress" role="status" aria-live="polite">
            <div className="pc-gym-progress-text">
              <span className="pc-gym-progress-title">Reading the machine…</span>
              <span className="pc-gym-progress-sub">
                Finding setup steps and safety tips.
              </span>
            </div>
          </div>
        ) : null}

        {identifyError ? (
          <div
            className="pc-gym-status pc-gym-status--error"
            role="alert"
          >
            <span>{identifyError}</span>
          </div>
        ) : null}

        {result && result.isMachine === false ? (
          <p className="pc-gym-note" role="status">
            {result.spokenSummary ||
              "That didn’t look like a gym machine. Try a clearer photo centered on one piece of equipment."}
          </p>
        ) : null}

        {hasIdentifiedMachine && steps.length > 0 ? (
          <ol className="pc-gym-steps">
            {steps.map((step, idx) => (
              <li key={`step-${idx}`}>{step}</li>
            ))}
          </ol>
        ) : null}

        {hasIdentifiedMachine ? (
          <p className="pc-gym-note">{note}</p>
        ) : null}

        {videoLoading ? (
          <div className="pc-gym-progress" role="status" aria-live="polite">
            <div className="pc-gym-progress-text">
              <span className="pc-gym-progress-title">
                {videoStageMessage || "Making your demo video…"}
              </span>
              <span className="pc-gym-progress-sub">
                {formatNumberUnit(videoElapsedSec, "s")} elapsed. Usually takes
                30 to {formatNumberUnit(60, "s")}.
              </span>
            </div>
            <button
              type="button"
              className="pc-gym-inline-link"
              onClick={handleCancelVideo}
            >
              Cancel
            </button>
          </div>
        ) : null}

        {videoError && !videoLoading ? (
          <div className="pc-gym-status pc-gym-status--error" role="alert">
            <span>{videoError}</span>
          </div>
        ) : null}

        <div className="pc-spacer" />
      </div>

      <footer className="pc-footer">
        {hasIdentifiedMachine ? (
          <ButtonRow>
            <Button
              variant="primary"
              onClick={handleGenerateVideo}
              disabled={videoLoading}
            >
              {videoError ? "Try video again" : "Show me a video"}
            </Button>
            <Button variant="secondary" onClick={handleToggleReadAloud}>
              {isLoadingAudio
                ? "Loading…"
                : isSpeaking
                  ? "Stop reading"
                  : "Read it aloud"}
            </Button>
          </ButtonRow>
        ) : (
          <ButtonRow>
            <Button
              variant="primary"
              onClick={openPicker}
              disabled={identifying}
            >
              {identifying ? "Reading…" : previewUrl ? "Try another photo" : "Photograph machine"}
            </Button>
          </ButtonRow>
        )}
        <Disclaimer />
      </footer>
    </ScreenFrame>
  );
}
