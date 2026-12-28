import React, { useEffect, useRef, useState } from "react";
import { createAudioRecorder, isAudioRecordingSupported } from "../lib/audioRecorder.js";
import { CameraIcon, MicIcon } from "./Icons.jsx";

function formatElapsed(seconds) {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function ConversationalBar({
  placeholder = "Say or type anything",
  disabled = false,
  isBusy = false,
  busyLabel = "",
  onSubmitText,
  onSubmitAudio,
  onOpenCamera,
  onPickPhotoFile,
  cameraInputMode = false,
  showDisclaimer = true
}) {
  const [text, setText] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [micError, setMicError] = useState("");
  const [isStartingMic, setIsStartingMic] = useState(false);
  const recorderRef = useRef(null);
  const fileInputRef = useRef(null);
  const onSubmitAudioRef = useRef(onSubmitAudio);
  onSubmitAudioRef.current = onSubmitAudio;

  useEffect(() => {
    return () => {
      if (recorderRef.current) {
        recorderRef.current.cancel().catch(() => {});
        recorderRef.current = null;
      }
    };
  }, []);

  const isLocked = disabled || isBusy;
  const usesFilePicker = Boolean(onPickPhotoFile) || cameraInputMode;

  const handleSubmit = () => {
    if (isLocked || isRecording) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    setMicError("");
    setText("");
    onSubmitText?.(trimmed);
  };

  const handleKeyDown = (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent?.isComposing) {
      event.preventDefault();
      handleSubmit();
    }
  };

  const handleMicToggle = async () => {
    if (isStartingMic) return;
    if (isRecording && recorderRef.current) {
      try {
        const result = await recorderRef.current.stop();
        setIsRecording(false);
        setElapsedSec(0);
        if (result?.blob) {
          onSubmitAudioRef.current?.(result.blob);
        }
      } catch (err) {
        setIsRecording(false);
        setElapsedSec(0);
        setMicError(err?.message || "Could not finish recording. You can type instead.");
      }
      return;
    }

    if (isLocked) return;
    setMicError("");

    if (!isAudioRecordingSupported()) {
      setMicError("Microphone is not supported in this browser. You can type instead.");
      return;
    }

    setIsStartingMic(true);
    try {
      const recorder = createAudioRecorder({
        onTick: (sec) => setElapsedSec(sec),
        onAutoStop: (result) => {
          setIsRecording(false);
          setElapsedSec(0);
          if (result?.blob) {
            onSubmitAudioRef.current?.(result.blob);
          }
        },
        onError: (err) => {
          setIsRecording(false);
          setElapsedSec(0);
          setMicError(err?.message || "Recording failed. You can type instead.");
        }
      });
      recorderRef.current = recorder;
      await recorder.start();
      setElapsedSec(0);
      setIsRecording(true);
    } catch (err) {
      recorderRef.current = null;
      setIsRecording(false);
      setElapsedSec(0);
      setMicError(err?.message || "Microphone permission denied. You can type instead.");
    } finally {
      setIsStartingMic(false);
    }
  };

  const handleCameraClick = () => {
    if (isLocked || isRecording) return;
    setMicError("");
    if (usesFilePicker && fileInputRef.current) {
      fileInputRef.current.value = "";
      fileInputRef.current.click();
      return;
    }
    onOpenCamera?.();
  };

  const handleFileChange = (event) => {
    const file = event.target?.files?.[0] || null;
    if (!file) return;
    if (onPickPhotoFile) {
      onPickPhotoFile(file);
    } else {
      onOpenCamera?.(file);
    }
    event.target.value = "";
  };

  const statusText = isRecording
    ? `Listening... tap to stop (${formatElapsed(elapsedSec)})`
    : isBusy && busyLabel
      ? busyLabel
      : "";

  return (
    <div
      className="pc-conv-bar"
      style={{
        position: "fixed",
        left: "50%",
        transform: "translateX(-50%)",
        bottom: 0,
        width: "100%",
        maxWidth: "var(--container-max, 600px)",
        background: "#FFFFFF",
        borderTop: "1px solid #EBEBEB",
        padding: "10px 16px calc(10px + env(safe-area-inset-bottom, 0px))",
        zIndex: 40,
        boxSizing: "border-box"
      }}
    >
      <style>{`
        @keyframes pc-mic-pulse {
          0%, 100% { transform: scale(1); opacity: 1; }
          50% { transform: scale(1.22); opacity: 0.65; }
        }
        .pc-conv-input::placeholder {
          color: #5A5F66;
        }
        .pc-conv-input:focus {
          outline: none;
        }
        .pc-conv-pill:focus-within {
          border-color: #1A1A1A;
        }
      `}</style>

      {(statusText || micError) && (
        <div
          role={micError ? "alert" : "status"}
          aria-live="polite"
          style={{
            display: "flex",
            alignItems: "center",
            gap: "6px",
            fontSize: "12px",
            fontWeight: 600,
            color: isRecording || micError ? "#B3261E" : "#5A5F66",
            marginBottom: "6px",
            padding: "0 4px"
          }}
        >
          {isRecording && (
            <span
              aria-hidden="true"
              style={{
                width: "8px",
                height: "8px",
                borderRadius: "999px",
                background: "#B3261E",
                flexShrink: 0,
                animation: "pc-mic-pulse 1.1s ease-in-out infinite"
              }}
            />
          )}
          <span>{micError || statusText}</span>
        </div>
      )}

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "10px"
        }}
      >
        <div
          className="pc-conv-pill"
          style={{
            flex: 1,
            display: "flex",
            alignItems: "center",
            background: "#F2F2F2",
            borderRadius: "999px",
            border: isRecording ? "1.5px solid #B3261E" : "1.5px solid transparent",
            minHeight: "48px",
            paddingLeft: "16px",
            paddingRight: "4px",
            boxSizing: "border-box",
            transition: "border-color 0.15s ease"
          }}
        >
          <input
            type="text"
            className="pc-conv-input"
            value={text}
            onChange={(event) => {
              if (micError) setMicError("");
              setText(event.target.value);
            }}
            onKeyDown={handleKeyDown}
            placeholder={isRecording ? "Listening..." : placeholder}
            disabled={isLocked || isRecording}
            enterKeyHint="send"
            aria-label={placeholder}
            style={{
              flex: 1,
              minWidth: 0,
              border: "none",
              background: "transparent",
              color: "#1A1A1A",
              fontSize: "15px",
              lineHeight: 1.3,
              padding: "10px 4px 10px 0",
              fontFamily: "inherit"
            }}
          />

          <button
            type="button"
            onClick={handleMicToggle}
            disabled={(isLocked && !isRecording) || isStartingMic}
            aria-label={isRecording ? "Stop voice recording" : "Speak what you ate"}
            aria-pressed={isRecording}
            style={{
              width: "40px",
              height: "40px",
              minWidth: "40px",
              minHeight: "40px",
              borderRadius: "999px",
              border: "none",
              background: isRecording ? "#B3261E" : "transparent",
              color: isRecording ? "#FFFFFF" : "#1A1A1A",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: isLocked && !isRecording ? "not-allowed" : "pointer",
              opacity: isLocked && !isRecording ? 0.45 : 1,
              padding: 0,
              animation: isRecording ? "pc-mic-pulse 1.3s ease-in-out infinite" : "none"
            }}
          >
            <MicIcon size={19} />
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleFileChange}
          aria-hidden="true"
          tabIndex={-1}
          style={{ display: "none" }}
        />

        <button
          type="button"
          onClick={handleCameraClick}
          disabled={isLocked || isRecording}
          aria-label="Open camera to scan plate"
          style={{
            width: "48px",
            height: "48px",
            minWidth: "48px",
            minHeight: "48px",
            borderRadius: "999px",
            border: "none",
            background: "#1A1A1A",
            color: "#FFFFFF",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: isLocked || isRecording ? "not-allowed" : "pointer",
            opacity: isLocked || isRecording ? 0.5 : 1,
            padding: 0,
            flexShrink: 0
          }}
        >
          <CameraIcon size={21} />
        </button>
      </div>

      {showDisclaimer && (
        <p
          style={{
            margin: "8px 0 0",
            textAlign: "center",
            fontSize: "11px",
            lineHeight: 1.3,
            color: "#5A5F66"
          }}
        >
          Estimates only. General meal planning, not medical advice.
        </p>
      )}
    </div>
  );
}

export default ConversationalBar;
