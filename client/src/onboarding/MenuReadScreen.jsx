import React, { useEffect, useMemo, useRef, useState } from "react";
import { normalizeMenuForStorage, uploadMenuFile, uploadMenuLink } from "../lib/menuClient.js";
import { getDisplayHostFromUrl, MENU_LINK_ERROR_NO_MENU, MENU_LINK_ERROR_OPEN } from "../lib/menuLink.js";
import { formatNumberUnit } from "../lib/dishFormat.js";
import { Button, ButtonRow, Disclaimer, ScreenFrame } from "../ui/index.js";
import {
  formatDishCountLabel,
  formatElapsedReading,
  formatSingleDayLinkNote,
  getReadingStageLabel,
  summarizeMenuDays
} from "./onboardingHelpers.js";
import "./onboarding.css";

export function MenuReadScreen({
  file = null,
  menuUrl = "",
  deviceId,
  uploadFn = uploadMenuFile,
  uploadLinkFn = uploadMenuLink,
  normalizeFn = normalizeMenuForStorage,
  onSuccess,
  onCancel,
  onRetry,
  onChooseFile,
  onSkip,
  allowSkip = true,
  autoContinueMs = 0,
  screenKey = "menu-read"
}) {
  const isLinkMode = Boolean(menuUrl && !file);
  const fileInputRef = useRef(null);
  const [status, setStatus] = useState("reading");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [errorMessage, setErrorMessage] = useState("");
  const [normalizedMenu, setNormalizedMenu] = useState(null);

  const abortRef = useRef(null);
  const autoTimerRef = useRef(null);
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;

  useEffect(() => {
    if (!file && !menuUrl) {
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
        menuUrl && !file
          ? uploadLinkFn({
              url: menuUrl,
              deviceId,
              signal: controller.signal
            })
          : uploadFn({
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
            apiResult?.message ||
              (menuUrl && !file
                ? MENU_LINK_ERROR_NO_MENU
                : "No days or dishes were found in that menu. Try a clearer photo or a PDF.")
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
          err?.message ||
            (menuUrl && !file
              ? MENU_LINK_ERROR_OPEN
              : "Could not read that menu. Please try a clearer photo or PDF.")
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
  }, [file, menuUrl, deviceId, uploadFn, uploadLinkFn, normalizeFn, autoContinueMs]);

  const daySummaries = useMemo(
    () => (normalizedMenu ? summarizeMenuDays(normalizedMenu) : []),
    [normalizedMenu]
  );

  const totalDishes = useMemo(
    () => daySummaries.reduce((sum, entry) => sum + entry.dishCount, 0),
    [daySummaries]
  );

  const sourceHost = useMemo(() => {
    if (normalizedMenu?.sourceHost) return normalizedMenu.sourceHost;
    if (normalizedMenu?.sourceUrl) return getDisplayHostFromUrl(normalizedMenu.sourceUrl);
    if (menuUrl) return getDisplayHostFromUrl(menuUrl);
    return "";
  }, [normalizedMenu, menuUrl]);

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

  const handleFallbackFileChange = (event) => {
    const picked = event.target.files?.[0];
    event.target.value = "";
    if (!picked) return;
    onChooseFile?.(picked);
  };

  if (status === "done" && normalizedMenu) {
    const dayWord = daySummaries.length === 1 ? "day" : "days";
    const singleDayNote = isLinkMode ? formatSingleDayLinkNote(daySummaries) : "";
    return (
      <ScreenFrame screenKey={`${screenKey}-done`}>
        <div className="pc-onb-body pc-onb-body--scroll">
          <h1 className="pc-onb-h1-read">Menu ready</h1>
          <p className="pc-onb-note">
            Found {formatNumberUnit(daySummaries.length, dayWord)} ·{" "}
            {formatDishCountLabel(totalDishes)}.
          </p>
          {singleDayNote && (
            <p className="pc-onb-note">{singleDayNote}</p>
          )}
          {sourceHost && (
            <p className="pc-onb-source-host">From {sourceHost}</p>
          )}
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
        {isLinkMode && (
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,application/pdf"
            className="pc-onb-hidden-input"
            aria-hidden="true"
            tabIndex={-1}
            onChange={handleFallbackFileChange}
          />
        )}
        <ButtonRow>
          <Button variant="primary" onClick={onRetry || onCancel}>
            Try again
          </Button>
          {isLinkMode ? (
            <Button
              variant="secondary"
              onClick={() => {
                if (onChooseFile) {
                  fileInputRef.current?.click();
                } else {
                  (onRetry || onCancel)?.();
                }
              }}
            >
              Choose a file
            </Button>
          ) : allowSkip ? (
            <Button variant="secondary" onClick={onSkip}>
              Skip for now
            </Button>
          ) : null}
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
              {isLinkMode && elapsedSeconds < 3
                ? "Opening the link"
                : getReadingStageLabel(elapsedSeconds)}
            </span>
            <span className="pc-onb-status-elapsed">
              {formatElapsedReading(elapsedSeconds)}
            </span>
          </div>
          <p className="pc-onb-note">
            {isLinkMode
              ? "This link is opened once and isn’t kept on the server."
              : "Your menu goes to Gemini to be read, and isn’t kept on the server."}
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
