import React, { useEffect, useMemo, useRef, useState } from "react";
import { AccessibleSheet } from "./AccessibleSheet.jsx";
import { AlertIcon, CheckIcon, CloudIcon, RefreshIcon } from "./Icons.jsx";
import { mergeImportedWorkouts, parseHevyCsv } from "../lib/hevyImport.js";
import { syncHevyApiWorkouts } from "../lib/machineClient.js";
import { formatDayKey } from "../lib/dayBoundary.js";
import { formatNumber } from "../lib/nutrition.js";
import "../tabs/WorkoutTab.css";

const HEVY_KEY_STORAGE = "pc_hevy_key_local";

function formatDurationShort(totalSeconds) {
  const safe = Math.max(0, Math.round(totalSeconds || 0));
  const mins = Math.round(safe / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

function readStoredHevyKey() {
  try {
    return globalThis.localStorage?.getItem(HEVY_KEY_STORAGE) || "";
  } catch {
    return "";
  }
}

function saveStoredHevyKey(key) {
  try {
    if (key) {
      globalThis.localStorage?.setItem(HEVY_KEY_STORAGE, key);
    } else {
      globalThis.localStorage?.removeItem(HEVY_KEY_STORAGE);
    }
  } catch {
    // Ignore storage errors
  }
}

function countSets(workout) {
  if (typeof workout?.totalSets === "number") return workout.totalSets;
  const exercises = Array.isArray(workout?.exercises) ? workout.exercises : [];
  return exercises.reduce((sum, ex) => sum + (Array.isArray(ex?.sets) ? ex.sets.length : 0), 0);
}

function WorkoutPreviewList({ workouts = [] }) {
  const visible = workouts.slice(0, 5);
  const extra = Math.max(0, workouts.length - visible.length);

  return (
    <div className="hv-preview-list">
      {visible.map((w, idx) => (
        <div key={w.externalId || w.id || idx} className="hv-preview-row">
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="hv-preview-name">{w.name || "Workout"}</div>
            <div className="wk-muted num">
              {formatDayKey(w.dateKey || w.timestamp)} · {formatDurationShort(w.durationSeconds)} ·{" "}
              {countSets(w)} sets
            </div>
          </div>
          <span className="wk-history-kcal num">
            -{formatNumber(Math.round(w.estimatedKcalBurned || 0))} kcal
          </span>
        </div>
      ))}
      {extra > 0 ? (
        <div className="wk-muted" style={{ textAlign: "center", paddingTop: 2 }}>
          +{extra} more {extra === 1 ? "workout" : "workouts"} included
        </div>
      ) : null}
    </div>
  );
}

export function HevyConnectModal({
  isOpen,
  deviceId,
  weightKg = 65,
  existingLogs = [],
  onImportWorkouts,
  onClose
}) {
  const csvInputRef = useRef(null);
  const [activeTab, setActiveTab] = useState("csv");

  // CSV state
  const [csvFileName, setCsvFileName] = useState("");
  const [csvError, setCsvError] = useState("");
  const [csvWorkouts, setCsvWorkouts] = useState([]);
  const [csvSkippedRows, setCsvSkippedRows] = useState(0);

  // API state
  const [apiKey, setApiKey] = useState("");
  const [rememberKey, setRememberKey] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [apiError, setApiError] = useState("");
  const [apiErrorCode, setApiErrorCode] = useState("");
  const [apiWorkouts, setApiWorkouts] = useState([]);

  // Import result feedback
  const [importSummary, setImportSummary] = useState(null);

  useEffect(() => {
    if (isOpen) {
      const saved = readStoredHevyKey();
      if (saved) {
        setApiKey(saved);
        setRememberKey(true);
      } else {
        setApiKey("");
        setRememberKey(false);
      }
      setCsvError("");
      setApiError("");
      setApiErrorCode("");
      setImportSummary(null);
    }
  }, [isOpen]);

  const csvTotalKcal = useMemo(
    () => csvWorkouts.reduce((sum, w) => sum + Math.round(w.estimatedKcalBurned || 0), 0),
    [csvWorkouts]
  );

  function handleClose() {
    setCsvError("");
    setApiError("");
    setApiErrorCode("");
    setImportSummary(null);
    onClose?.();
  }

  async function handleCsvFileChange(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setCsvError("");
    setImportSummary(null);
    setCsvFileName(file.name || "workouts.csv");

    try {
      const text = await file.text();
      const parsed = parseHevyCsv(text, { weightKg: weightKg || 65 });
      if (parsed.error) {
        setCsvWorkouts([]);
        setCsvSkippedRows(0);
        setCsvError(parsed.error);
        return;
      }
      if (!parsed.workouts.length) {
        setCsvWorkouts([]);
        setCsvSkippedRows(parsed.skippedRows || 0);
        setCsvError("No complete workouts were found in this CSV file.");
        return;
      }
      setCsvWorkouts(parsed.workouts);
      setCsvSkippedRows(parsed.skippedRows || 0);
    } catch {
      setCsvWorkouts([]);
      setCsvSkippedRows(0);
      setCsvError("Could not read that CSV file. Please try exporting again from Hevy.");
    }
  }

  function handleCommitImport(workouts) {
    if (!Array.isArray(workouts) || workouts.length === 0) return;

    const previewMerge = mergeImportedWorkouts(existingLogs, workouts);
    const parentResult = onImportWorkouts?.(workouts);

    const addedCount =
      typeof parentResult?.addedCount === "number"
        ? parentResult.addedCount
        : previewMerge.addedCount;
    const skippedCount =
      typeof parentResult?.skippedCount === "number"
        ? parentResult.skippedCount
        : previewMerge.skippedCount;

    setImportSummary({ addedCount, skippedCount });
  }

  function handleRememberToggle(event) {
    const checked = event.target.checked;
    setRememberKey(checked);
    if (checked) {
      saveStoredHevyKey(apiKey.trim());
    } else {
      saveStoredHevyKey("");
    }
  }

  function handleApiKeyChange(event) {
    const value = event.target.value;
    setApiKey(value);
    if (rememberKey) {
      saveStoredHevyKey(value.trim());
    }
  }

  async function handleSyncApi(event) {
    event.preventDefault();
    const trimmed = apiKey.trim();
    if (!trimmed) {
      setApiError("Paste your Hevy Pro API key first.");
      setApiErrorCode("INVALID_REQUEST");
      return;
    }

    if (rememberKey) {
      saveStoredHevyKey(trimmed);
    } else {
      saveStoredHevyKey("");
    }

    setSyncing(true);
    setApiError("");
    setApiErrorCode("");
    setApiWorkouts([]);
    setImportSummary(null);

    try {
      const data = await syncHevyApiWorkouts({
        apiKey: trimmed,
        pageSize: 10,
        deviceId
      });
      const fetched = Array.isArray(data?.workouts) ? data.workouts : [];
      if (fetched.length === 0) {
        setApiError("No recent workouts were returned by Hevy.");
      } else {
        setApiWorkouts(fetched);
      }
    } catch (err) {
      setApiErrorCode(err?.code || "");
      setApiError(err?.message || "Could not sync workouts from Hevy.");
    } finally {
      setSyncing(false);
    }
  }

  return (
    <AccessibleSheet
      isOpen={isOpen}
      onClose={handleClose}
      title="Connect Hevy"
      subtitle="Import workouts to track burn automatically"
    >
      <div className="wk-stack">
        <div className="hv-tabs" role="tablist" aria-label="Hevy import method">
          <button
            type="button"
            role="tab"
            id="hevy-tab-csv"
            aria-selected={activeTab === "csv"}
            className={`hv-tab-btn${activeTab === "csv" ? " hv-tab-btn-active" : ""}`}
            onClick={() => {
              setActiveTab("csv");
              setImportSummary(null);
            }}
          >
            Import CSV (Hevy Free)
          </button>
          <button
            type="button"
            role="tab"
            id="hevy-tab-api"
            aria-selected={activeTab === "api"}
            className={`hv-tab-btn${activeTab === "api" ? " hv-tab-btn-active" : ""}`}
            onClick={() => {
              setActiveTab("api");
              setImportSummary(null);
            }}
          >
            Live Sync (Hevy Pro)
          </button>
        </div>

        {importSummary ? (
          <div className="mv-alert mv-alert-green" role="status">
            <CheckIcon size={18} />
            <div className="mv-alert-body">
              <div style={{ fontWeight: 700 }}>
                Added {importSummary.addedCount}{" "}
                {importSummary.addedCount === 1 ? "workout" : "workouts"}
                {importSummary.skippedCount > 0
                  ? ` (skipped ${importSummary.skippedCount} ${
                      importSummary.skippedCount === 1 ? "duplicate" : "duplicates"
                    })`
                  : ""}
                .
              </div>
              <button
                type="button"
                className="btn btn-primary"
                style={{ alignSelf: "flex-start", marginTop: 8 }}
                onClick={handleClose}
              >
                Done
              </button>
            </div>
          </div>
        ) : null}

        {activeTab === "csv" ? (
          <div role="tabpanel" aria-labelledby="hevy-tab-csv" className="wk-stack">
            <div className="hv-steps-box">
              <div className="hv-steps-title">How to export from Hevy Free</div>
              <p className="hv-steps-path">
                Hevy app → Profile → Settings → Export &amp; Import Data → Export Workouts (.csv)
              </p>
            </div>

            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={handleCsvFileChange}
            />

            <button
              type="button"
              className="btn btn-secondary"
              style={{ width: "100%", minHeight: 48 }}
              onClick={() => csvInputRef.current?.click()}
            >
              {csvFileName ? `Choose another CSV (${csvFileName})` : "Upload Hevy Workouts CSV"}
            </button>

            {csvError ? (
              <div className="mv-alert mv-alert-danger" role="alert">
                <AlertIcon size={18} />
                <div className="mv-alert-body">{csvError}</div>
              </div>
            ) : null}

            {csvWorkouts.length > 0 ? (
              <div className="hv-preview-card">
                <div className="hv-stats-row num">
                  <span className="wk-chip wk-chip-accent">
                    {csvWorkouts.length} {csvWorkouts.length === 1 ? "workout" : "workouts"}
                  </span>
                  <span className="wk-chip wk-chip-green">
                    {formatNumber(csvTotalKcal)} kcal total
                  </span>
                  {csvSkippedRows > 0 ? (
                    <span className="wk-chip">
                      {csvSkippedRows} skipped {csvSkippedRows === 1 ? "row" : "rows"}
                    </span>
                  ) : null}
                </div>

                <WorkoutPreviewList workouts={csvWorkouts} />

                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: "100%", minHeight: 48 }}
                  onClick={() => handleCommitImport(csvWorkouts)}
                >
                  Import {csvWorkouts.length}{" "}
                  {csvWorkouts.length === 1 ? "Workout" : "Workouts"}
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <form
            role="tabpanel"
            aria-labelledby="hevy-tab-api"
            className="wk-stack"
            onSubmit={handleSyncApi}
          >
            <div className="hv-steps-box">
              <div className="wk-row" style={{ fontWeight: 700, fontSize: "0.875rem", marginBottom: 2 }}>
                <CloudIcon size={16} />
                <span>Direct Hevy Pro API Sync</span>
              </div>
              <p className="hv-steps-path" style={{ margin: 0 }}>
                Requires Hevy Pro. Your key is sent only to fetch workouts and is never saved on our servers.
              </p>
            </div>

            <div className="field">
              <label htmlFor="hevy-api-key-input" className="field-label">
                Hevy API Key
              </label>
              <input
                id="hevy-api-key-input"
                type="password"
                className="modal-input"
                value={apiKey}
                onChange={handleApiKeyChange}
                placeholder="Paste your Hevy Pro API key"
                autoComplete="off"
                spellCheck="false"
              />
            </div>

            <label className="hv-checkbox-row">
              <input
                type="checkbox"
                className="wk-equip-checkbox"
                checked={rememberKey}
                onChange={handleRememberToggle}
              />
              <span>Remember on this device only</span>
            </label>

            <button
              type="submit"
              className="btn btn-primary"
              style={{ width: "100%", minHeight: 48 }}
              disabled={syncing}
            >
              {syncing ? (
                <>
                  <span className="mv-spinner mv-spinner-light" aria-hidden="true" />
                  Syncing...
                </>
              ) : (
                <>
                  <RefreshIcon size={16} />
                  Sync Recent Workouts
                </>
              )}
            </button>

            {apiError ? (
              <div className="mv-alert mv-alert-danger" role="alert">
                <AlertIcon size={18} />
                <div className="mv-alert-body">
                  <div>{apiError}</div>
                  {apiErrorCode === "HEVY_AUTH_FAILED" ? (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ alignSelf: "flex-start", marginTop: 8 }}
                      onClick={() => setActiveTab("csv")}
                    >
                      Switch to Import CSV (Free)
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {apiWorkouts.length > 0 ? (
              <div className="hv-preview-card">
                <div className="hv-stats-row num">
                  <span className="wk-chip wk-chip-accent">
                    {apiWorkouts.length} fetched
                  </span>
                </div>
                <WorkoutPreviewList workouts={apiWorkouts} />
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: "100%", minHeight: 48 }}
                  onClick={() => handleCommitImport(apiWorkouts)}
                >
                  Add to Diary
                </button>
              </div>
            ) : null}
          </form>
        )}
      </div>
    </AccessibleSheet>
  );
}
