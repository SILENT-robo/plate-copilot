import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Disclaimer,
  ScreenFrame,
  TopBar,
} from "../ui/index.js";
import { formatDayKey } from "../lib/dayBoundary.js";
import { mergeImportedWorkouts, parseHevyCsv } from "../lib/hevyImport.js";
import { syncHevyApiWorkouts } from "../lib/machineClient.js";
import {
  countWorkoutSets,
  formatBurnKcal,
  formatWorkoutDuration,
  safeWeightKg,
} from "./gymLogic.js";
import "./gym.css";

const HEVY_KEY_STORAGE = "pc_hevy_key_local";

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

function WorkoutPreviewList({ workouts }) {
  const visible = workouts.slice(0, 5);
  const extra = Math.max(0, workouts.length - visible.length);

  return (
    <div className="pc-list" role="list" aria-label="Workouts ready to import">
      {visible.map((w, idx) => {
        const sets = countWorkoutSets(w);
        return (
          <div
            key={w.externalId || w.id || idx}
            className="pc-list-row"
            role="listitem"
          >
            <span className="pc-list-row-title">
              {w.name || "Workout"}
              <span className="pc-list-row-sub">
                {formatDayKey(w.dateKey || w.timestamp)} ·{" "}
                {formatWorkoutDuration(w.durationSeconds)}
                {sets > 0 ? ` · ${sets} ${sets === 1 ? "set" : "sets"}` : ""}
              </span>
            </span>
            <span className="pc-list-row-value">
              {formatBurnKcal(w.estimatedKcalBurned || 0)}
            </span>
          </div>
        );
      })}
      {extra > 0 ? (
        <p className="pc-gym-note" style={{ paddingTop: 8 }}>
          And {extra} more {extra === 1 ? "workout" : "workouts"}.
        </p>
      ) : null}
    </div>
  );
}

export function HevyImportScreen({
  deviceId,
  weightKg = 65,
  existingLogs = [],
  onMergeWorkoutLogs,
  onSaveWorkoutLog,
  onBack,
}) {
  const csvInputRef = useRef(null);
  const resolvedWeight = safeWeightKg(weightKg);

  const [activeTab, setActiveTab] = useState("csv");

  const [csvFileName, setCsvFileName] = useState("");
  const [csvError, setCsvError] = useState("");
  const [csvWorkouts, setCsvWorkouts] = useState([]);
  const [csvSkippedRows, setCsvSkippedRows] = useState(0);

  const [apiKey, setApiKey] = useState("");
  const [rememberKey, setRememberKey] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [apiError, setApiError] = useState("");
  const [apiErrorCode, setApiErrorCode] = useState("");
  const [apiWorkouts, setApiWorkouts] = useState([]);

  const [importSummary, setImportSummary] = useState(null);

  useEffect(() => {
    const saved = readStoredHevyKey();
    if (saved) {
      setApiKey(saved);
      setRememberKey(true);
    }
  }, []);

  const csvTotalKcal = useMemo(
    () =>
      csvWorkouts.reduce(
        (sum, w) => sum + Math.round(w.estimatedKcalBurned || 0),
        0
      ),
    [csvWorkouts]
  );

  async function handleCsvFileChange(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setCsvError("");
    setImportSummary(null);
    setCsvFileName(file.name || "workouts.csv");

    try {
      const text = await file.text();
      const parsed = parseHevyCsv(text, { weightKg: resolvedWeight });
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
      setCsvError(
        "Could not read that CSV file. Try exporting it again from Hevy."
      );
    }
  }

  function handleCommitImport(workouts) {
    if (!Array.isArray(workouts) || workouts.length === 0) return;
    const mergePreview = mergeImportedWorkouts(existingLogs, workouts);
    let addedCount = mergePreview.addedCount;
    let skippedCount = mergePreview.skippedCount;

    if (typeof onMergeWorkoutLogs === "function") {
      const result = onMergeWorkoutLogs(workouts);
      if (typeof result?.addedCount === "number") addedCount = result.addedCount;
      if (typeof result?.skippedCount === "number") {
        skippedCount = result.skippedCount;
      }
    } else if (typeof onSaveWorkoutLog === "function") {
      const existingIds = new Set(
        (Array.isArray(existingLogs) ? existingLogs : []).map(
          (item) => item?.externalId || item?.id
        )
      );
      for (const item of mergePreview.merged) {
        const key = item?.externalId || item?.id;
        if (!existingIds.has(key)) {
          onSaveWorkoutLog(item);
        }
      }
    }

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
        deviceId,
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
    <ScreenFrame screenKey="hevy">
      <TopBar onBack={onBack} backLabel="Back" title="Import from Hevy" />

      <div className="pc-gym-body">
        <h1 className="pc-gym-heading" data-screen-heading>
          Bring your workouts over.
        </h1>

        <div className="pc-gym-tabs" role="tablist" aria-label="Import method">
          <button
            type="button"
            role="tab"
            id="hevy-tab-csv"
            aria-selected={activeTab === "csv"}
            className={`pc-gym-tab${activeTab === "csv" ? " pc-gym-tab--active" : ""}`}
            onClick={() => {
              setActiveTab("csv");
              setImportSummary(null);
            }}
          >
            CSV file (Free)
          </button>
          <button
            type="button"
            role="tab"
            id="hevy-tab-api"
            aria-selected={activeTab === "api"}
            className={`pc-gym-tab${activeTab === "api" ? " pc-gym-tab--active" : ""}`}
            onClick={() => {
              setActiveTab("api");
              setImportSummary(null);
            }}
          >
            Hevy Pro key
          </button>
        </div>

        {importSummary ? (
          <div className="pc-gym-status" role="status" aria-live="polite">
            <span>
              Added {importSummary.addedCount}{" "}
              {importSummary.addedCount === 1 ? "workout" : "workouts"}
              {importSummary.skippedCount > 0
                ? `, skipped ${importSummary.skippedCount} ${
                    importSummary.skippedCount === 1 ? "duplicate" : "duplicates"
                  }`
                : ""}
              .
            </span>
          </div>
        ) : null}

        {activeTab === "csv" ? (
          <div
            role="tabpanel"
            aria-labelledby="hevy-tab-csv"
            className="pc-gym-section"
          >
            <p className="pc-gym-note">
              In Hevy: Profile → Settings → Export &amp; Import Data → Export
              Workouts (.csv). Your file is read on this phone and never uploaded.
            </p>

            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,text/csv"
              className="pc-gym-sr-only"
              onChange={handleCsvFileChange}
            />

            <Button
              variant={csvWorkouts.length > 0 ? "secondary" : "primary"}
              onClick={() => csvInputRef.current?.click()}
            >
              {csvFileName ? `Choose another (${csvFileName})` : "Choose CSV file"}
            </Button>

            {csvError ? (
              <div className="pc-gym-status pc-gym-status--error" role="alert">
                <span>{csvError}</span>
              </div>
            ) : null}

            {csvWorkouts.length > 0 ? (
              <div className="pc-gym-section">
                <div className="pc-gym-meta-row">
                  <span>
                    {csvWorkouts.length}{" "}
                    {csvWorkouts.length === 1 ? "workout" : "workouts"}
                    {csvSkippedRows > 0 ? ` · ${csvSkippedRows} skipped` : ""}
                  </span>
                  <span>{formatBurnKcal(csvTotalKcal)} total</span>
                </div>

                <WorkoutPreviewList workouts={csvWorkouts} />

                <Button
                  variant="primary"
                  onClick={() => handleCommitImport(csvWorkouts)}
                >
                  Import {csvWorkouts.length}{" "}
                  {csvWorkouts.length === 1 ? "workout" : "workouts"}
                </Button>
              </div>
            ) : null}
          </div>
        ) : (
          <form
            role="tabpanel"
            aria-labelledby="hevy-tab-api"
            className="pc-gym-section"
            onSubmit={handleSyncApi}
          >
            <p className="pc-gym-privacy-note">
              Requires Hevy Pro. Your key is never sent to Gemini and is never
              saved on our servers. It stays only in memory unless you choose to
              remember it on this device.
            </p>

            <label className="pc-field" htmlFor="hevy-api-key-input">
              Hevy API key
              <input
                id="hevy-api-key-input"
                type="password"
                className="pc-input"
                value={apiKey}
                onChange={handleApiKeyChange}
                placeholder="Paste your Hevy Pro key"
                autoComplete="off"
                spellCheck="false"
              />
            </label>

            <label className="pc-gym-checkbox-row">
              <input
                type="checkbox"
                className="pc-gym-checkbox"
                checked={rememberKey}
                onChange={handleRememberToggle}
              />
              <span>Remember on this device only</span>
            </label>

            <Button
              type="submit"
              variant={apiWorkouts.length > 0 ? "secondary" : "primary"}
              disabled={syncing}
            >
              {syncing ? "Syncing…" : "Sync recent workouts"}
            </Button>

            {apiError ? (
              <div className="pc-gym-status pc-gym-status--error" role="alert">
                <span>{apiError}</span>
                {apiErrorCode === "HEVY_AUTH_FAILED" ? (
                  <button
                    type="button"
                    className="pc-gym-inline-link"
                    onClick={() => setActiveTab("csv")}
                  >
                    Use CSV
                  </button>
                ) : null}
              </div>
            ) : null}

            {apiWorkouts.length > 0 ? (
              <div className="pc-gym-section">
                <div className="pc-gym-meta-row">
                  <span>{apiWorkouts.length} found</span>
                </div>
                <WorkoutPreviewList workouts={apiWorkouts} />
                <Button
                  variant="primary"
                  onClick={() => handleCommitImport(apiWorkouts)}
                >
                  Import {apiWorkouts.length}{" "}
                  {apiWorkouts.length === 1 ? "workout" : "workouts"}
                </Button>
              </div>
            ) : null}
          </form>
        )}

        <div className="pc-spacer" />
      </div>

      <Disclaimer />
    </ScreenFrame>
  );
}
