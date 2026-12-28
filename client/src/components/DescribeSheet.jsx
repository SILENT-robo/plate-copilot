import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  createAudioRecorder,
  isAudioRecordingSupported,
  MAX_RECORDING_SECONDS
} from "../lib/audioRecorder.js";
import { getLogicalDayKey, getMealLabel, MEAL_TYPES } from "../lib/dayBoundary.js";
import { describeMeal, MAX_DESCRIBE_TEXT_LENGTH } from "../lib/describeClient.js";
import { normalizeAnalyzedItem } from "../lib/nutrition.js";
import { getMenuDishNames } from "../lib/planClient.js";
import { createTapLock } from "../lib/quickLog.js";
import { generateUuidV4 } from "../lib/uuid.js";
import { AccessibleSheet } from "./AccessibleSheet.jsx";
import { AlertIcon, CheckIcon, MicIcon } from "./Icons.jsx";

export function DescribeSheet({
  isOpen = true,
  onClose,
  mealType: initialMealType = "lunch",
  dayKey,
  menu,
  deviceId,
  onMealLogged,
  restoreFocusTo
}) {
  const effectiveDayKey = dayKey || getLogicalDayKey(new Date());
  const [activeMealType, setActiveMealType] = useState(
    MEAL_TYPES.includes(initialMealType) ? initialMealType : "lunch"
  );
  const [text, setText] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [micNote, setMicNote] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const recorderRef = useRef(null);
  const abortRef = useRef(null);
  const tapLockRef = useRef(null);
  if (!tapLockRef.current) {
    tapLockRef.current = createTapLock({ cooldownMs: 600 });
  }

  const micSupported = useMemo(() => isAudioRecordingSupported(), []);
  const hints = useMemo(
    () => getMenuDishNames(menu, effectiveDayKey, activeMealType),
    [menu, effectiveDayKey, activeMealType]
  );

  useEffect(() => {
    if (isOpen) {
      if (MEAL_TYPES.includes(initialMealType)) {
        setActiveMealType(initialMealType);
      }
      setErrorMessage("");
      setMicNote(
        isAudioRecordingSupported()
          ? ""
          : "Microphone recording is not available in this browser. You can type what you ate below."
      );
    }
    return () => {
      recorderRef.current?.cancel?.();
      recorderRef.current = null;
      abortRef.current?.abort();
      abortRef.current = null;
      setIsRecording(false);
      setElapsedSec(0);
    };
  }, [isOpen, initialMealType]);

  const submitDescribeResult = async ({ textInput, audioBlob }) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsSubmitting(true);
    setErrorMessage("");
    try {
      const result = await describeMeal({
        text: textInput,
        audioBlob,
        hints,
        deviceId,
        signal: controller.signal
      });
      if (controller.signal.aborted) return;

      const rawItems = Array.isArray(result.items) ? result.items : [];
      if (rawItems.length === 0) {
        setErrorMessage(
          "No food items were found in that description. Try naming the dishes you ate."
        );
        return;
      }

      const now = new Date();
      const newMeal = {
        id: generateUuidV4(),
        mealType: activeMealType,
        timestamp: now.getTime(),
        dayKey: getLogicalDayKey(now),
        items: rawItems.map((item) => normalizeAnalyzedItem(item, generateUuidV4()))
      };

      setText("");
      onMealLogged?.(newMeal);
      onClose?.();
    } catch (err) {
      if (err?.name === "AbortError" || controller.signal.aborted) return;
      setErrorMessage(
        err?.message || "Could not understand that meal description. Please try again."
      );
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setIsSubmitting(false);
      }
    }
  };

  const handleToggleMic = async () => {
    if (isSubmitting) return;

    if (isRecording) {
      const recorder = recorderRef.current;
      recorderRef.current = null;
      setIsRecording(false);
      setElapsedSec(0);
      if (!recorder) return;

      tapLockRef.current.run(async () => {
        try {
          const recording = await recorder.stop();
          if (recording?.blob) {
            await submitDescribeResult({ audioBlob: recording.blob });
          }
        } catch (err) {
          setMicNote(
            err?.message || "Could not finish the recording. You can still type what you ate."
          );
        }
      });
      return;
    }

    setErrorMessage("");
    setMicNote("");

    const recorder = createAudioRecorder({
      maxSeconds: MAX_RECORDING_SECONDS,
      onTick: (sec) => setElapsedSec(sec),
      onAutoStop: (recording) => {
        recorderRef.current = null;
        setIsRecording(false);
        setElapsedSec(0);
        if (recording?.blob) {
          tapLockRef.current.run(() => submitDescribeResult({ audioBlob: recording.blob }));
        }
      },
      onError: (err) => {
        recorderRef.current = null;
        setIsRecording(false);
        setElapsedSec(0);
        setMicNote(err?.message || "Microphone stopped unexpectedly. Typing still works below.");
      }
    });

    try {
      await recorder.start();
      recorderRef.current = recorder;
      setElapsedSec(0);
      setIsRecording(true);
    } catch (err) {
      recorderRef.current = null;
      setIsRecording(false);
      setMicNote(
        err?.message ||
          "Microphone permission was declined or unavailable. You can still type what you ate below."
      );
    }
  };

  const handleSubmitText = (event) => {
    event.preventDefault();
    if (isSubmitting || isRecording || !text.trim()) return;

    tapLockRef.current.run(async () => {
      await submitDescribeResult({ textInput: text });
    });
  };

  return (
    <AccessibleSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Say or type what you ate"
      restoreFocusTo={restoreFocusTo}
    >
      <div className="meal-type-pills" role="group" aria-label="Meal time">
        {MEAL_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            className="meal-pill"
            aria-pressed={activeMealType === type}
            disabled={isSubmitting || isRecording}
            onClick={() => setActiveMealType(type)}
          >
            {getMealLabel(type)}
          </button>
        ))}
      </div>

      <p className="brand-subtitle" style={{ margin: "0 0 10px" }}>
        Speech and typed text are sent to Gemini to be read. Recordings are not stored.
      </p>

      <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "10px", flexWrap: "wrap" }}>
        <button
          type="button"
          className={`voice-btn${isRecording ? " voice-btn-listening" : ""}`}
          disabled={isSubmitting || (!micSupported && !isRecording)}
          onClick={handleToggleMic}
        >
          <MicIcon size={18} />
          <span>
            {isRecording
              ? `Stop & read (${elapsedSec}s / ${MAX_RECORDING_SECONDS}s)`
              : "Record voice (up to 30s)"}
          </span>
        </button>
        {isRecording && (
          <span className="brand-subtitle num" role="status" aria-live="polite">
            Listening... tap Stop when done
          </span>
        )}
      </div>

      {micNote && (
        <div className="notice notice-info" role="status">
          <div className="notice-body">
            <span>{micNote}</span>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmitText}>
        <div className="modal-field">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <label htmlFor="describe-meal-textarea" className="field-label">
              Or type in Hindi, English, or Hinglish
            </label>
            <span className="brand-subtitle num">
              {text.length} / {MAX_DESCRIBE_TEXT_LENGTH}
            </span>
          </div>
          <textarea
            id="describe-meal-textarea"
            className="modal-textarea"
            maxLength={MAX_DESCRIBE_TEXT_LENGTH}
            placeholder="e.g. do roti, 1 katori dal aur dahi"
            value={text}
            disabled={isSubmitting || isRecording}
            onChange={(e) => {
              setText(e.target.value);
              if (errorMessage) setErrorMessage("");
            }}
          />
        </div>

        {errorMessage && (
          <div className="notice notice-error" role="alert">
            <div className="notice-body">
              <AlertIcon size={18} />
              <span>{errorMessage}</span>
            </div>
          </div>
        )}

        <div className="form-actions">
          <button
            type="submit"
            className="btn btn-primary"
            style={{ flex: 1 }}
            disabled={isSubmitting || isRecording || !text.trim()}
          >
            <CheckIcon size={18} />
            <span>{isSubmitting ? "Reading meal..." : "Log meal"}</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={isSubmitting}
            onClick={onClose}
          >
            Cancel
          </button>
        </div>
      </form>
    </AccessibleSheet>
  );
}
