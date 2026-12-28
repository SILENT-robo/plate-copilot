import React, { useEffect, useMemo, useRef, useState } from "react";
import { normalizeMenuForStorage, uploadMenuFile } from "../lib/menuClient.js";
import { formatNumberUnit } from "../lib/dishFormat.js";
import { Button, ButtonRow, Disclaimer, ScreenFrame } from "../ui/index.js";
import {
  formatDishCountLabel,
  formatElapsedReading,
  getReadingStageLabel,
  summarizeMenuDays
} from "./onboardingHelpers.js";
import "./onboarding.css";

export function MenuReadScreen({
  file,
  deviceId,
  uploadFn = uploadMenuFile,
  normalizeFn = normalizeMenuForStorage,
  onSuccess,
  onCancel,
  onRetry,
  onSkip,
  allowSkip = true,
  autoContinueMs = 0,
  screenKey = "menu-read"
}) {
  const [status, setStatus] = useState("reading");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [errorMessage, setErrorMessage] = useState("");
  const [normalizedMenu, setNormalizedMenu] = useState(null);

  const abortRef = useRef(null);
  const autoTimerRef = useRef(null);
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;

  useEffect(() => {
    if (!file) {
      setStatus("error");
      setErrorMessage("No menu file selected. Please choose a photo or PDF.");
      return undefined;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    let cancelled = false;

    setStatus("reading");
    setElapsedSeconds(0);
    setErrorMessage("");
    setNormalizedMenu(null);

    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (cancelled) return;
      const secs = Math.floor((Date.now() - startedAt) / 1000);
      setElapsedSeconds(secs);
    }, 1000);

    Promise.resolve()
      .then(() =>
        uploadFn({
          file,
          deviceId,
          signal: controller.signal
        })
      )
      .then((apiResult) => {
        if (cancelled) return;
        const normalized = normalizeFn(apiResult);
        const days = Array.isArray(normalized?.days) ? normalized.days : [];
        if (days.length === 0) {
          setStatus("error");
          setErrorMessage(
            "No days or dishes were found in that menu. Try a clearer photo or a PDF."
          );
          return;
        }
        setNormalizedMenu(normalized);
        setStatus("done");
        if (autoContinueMs > 0) {
          autoTimerRef.current = setTimeout(() => {
            if (!cancelled) onSuccessRef.current?.(normalized);
          }, autoContinueMs);
        }
      })
      .catch((err) => {
        if (cancelled || err?.name === "AbortError") return;
        setStatus("error");
        setErrorMessage(
          err?.message || "Could not read that menu. Please try a clearer photo or PDF."
        );
      })
      .finally(() => {
        clearInterval(timer);
      });

    return () => {
      cancelled = true;
      clearInterval(timer);
      if (autoTimerRef.current) {
        clearTimeout(autoTimerRef.current);
        autoTimerRef.current = null;
      }
      controller.abort();
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    };
  }, [file, deviceId, uploadFn, normalizeFn, autoContinueMs]);

  const daySummaries = useMemo(
    () => (normalizedMenu ? summarizeMenuDays(normalizedMenu) : []),
    [normalizedMenu]
  );

  const totalDishes = useMemo(
    () => daySummaries.reduce((sum, entry) => sum + entry.dishCount, 0),
    [daySummaries]
  );

  const handleCancel = () => {
    abortRef.current?.abort();
    onCancel?.();
  };

  const handleContinue = () => {
    if (autoTimerRef.current) {
      clearTimeout(autoTimerRef.current);
      autoTimerRef.current = null;
    }
    if (normalizedMenu) {
      onSuccess?.(normalizedMenu);
    }
  };

  if (status === "done" && normalizedMenu) {
    const dayWord = daySummaries.length === 1 ? "day" : "days";
    return (
      <ScreenFrame screenKey={`${screenKey}-done`}>
        <div className="pc-onb-body pc-onb-body--scroll">
          <h1 className="pc-onb-h1-read">Menu ready</h1>
          <p className="pc-onb-note">
            Found {formatNumberUnit(daySummaries.length, dayWord)} ·{" "}
            {formatDishCountLabel(totalDishes)}.
          </p>
          <div className="pc-onb-day-list" aria-label="Menu days read">
            {daySummaries.map((entry) => (
              <div key={entry.day} className="pc-onb-day-row">
                <span className="pc-onb-day-name">{entry.label}</span>
                <span className="pc-onb-day-count">{entry.countLabel}</span>
              </div>
            ))}
          </div>
          <div className="pc-spacer" />
        </div>
        <ButtonRow>
          <Button variant="primary" onClick={handleContinue}>
            Continue
          </Button>
        </ButtonRow>
        <Disclaimer />
      </ScreenFrame>
    );
  }

  if (status === "error") {
    return (
      <ScreenFrame screenKey={`${screenKey}-error`}>
        <div className="pc-onb-body">
          <h1 className="pc-onb-h1-read">Couldn’t read that menu</h1>
          <p className="pc-sentence pc-sentence--lg" role="alert">
            {errorMessage}
          </p>
          <div className="pc-spacer" />
        </div>
        <ButtonRow>
          <Button variant="primary" onClick={onRetry || onCancel}>
            Try again
          </Button>
          {allowSkip && (
            <Button variant="secondary" onClick={onSkip}>
              Skip for now
            </Button>
          )}
        </ButtonRow>
        <Disclaimer />
      </ScreenFrame>
    );
  }

  return (
    <ScreenFrame screenKey={screenKey}>
      <div className="pc-onb-body">
        <h1 className="pc-onb-h1-read">Reading your menu</h1>
        <p className="pc-onb-note">This takes about 20 seconds.</p>
        <div className="pc-onb-status-block" role="status" aria-live="polite">
          <div className="pc-onb-status-row">
            <span className="pc-onb-status-label">
              {getReadingStageLabel(elapsedSeconds)}
            </span>
            <span className="pc-onb-status-elapsed">
              {formatElapsedReading(elapsedSeconds)}
            </span>
          </div>
          <p className="pc-onb-note">
            Your menu goes to Gemini to be read, and isn’t kept on the server.
          </p>
        </div>
        <div className="pc-spacer" />
      </div>
      <ButtonRow>
        <Button variant="secondary" onClick={handleCancel}>
          Cancel
        </Button>
      </ButtonRow>
      <Disclaimer />
    </ScreenFrame>
  );
}
