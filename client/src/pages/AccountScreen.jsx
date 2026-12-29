import React, { useEffect, useId, useRef, useState } from "react";
import { loginAccount, signupAccount } from "../lib/accountClient.js";
import { FREE_GEMINI_ACCOUNT_PRIVACY_TEXT } from "../lib/healthClient.js";
import { Button, ButtonRow, Disclaimer, ScreenFrame, Sentence, TopBar } from "../ui/index.js";
import {
  formatLastSyncedText,
  getFriendlyAccountError,
  getSyncStatusText,
  validateAccountForm
} from "./pagesHelpers.js";
import "./pages.css";

function getSummaryLine(summary, fallback) {
  if (!summary) return fallback;
  if (typeof summary === "string") return summary;
  if (typeof summary.summaryText === "string" && summary.summaryText.trim()) {
    return summary.summaryText;
  }
  return fallback;
}

/**
 * Reusable flat prompt shown whenever BOTH this phone and the cloud backup
 * contain meaningful differing data on sign-in. Prevents silent overwrites.
 */
export function SyncConflictPrompt({
  localSummary = null,
  cloudSummary = null,
  busy = false,
  onResolve,
  onCancel
}) {
  const localText = getSummaryLine(localSummary, "Saved data on this phone");
  const cloudText = getSummaryLine(cloudSummary, "Saved data in your backup");

  return (
    <div className="pc-body" style={{ gap: "20px" }} role="region" aria-label="Choose which data to keep">
      <h1 className="pc-pages-heading-sm">You have data in two places.</h1>

      <Sentence size="lg">
        This phone and your private backup both have saved data. Choose what to keep so nothing is
        lost by mistake.
      </Sentence>

      <div className="pc-list">
        <div className="pc-list-row">
          <span className="pc-list-row-title">This phone</span>
          <span
            className="pc-list-row-value"
            style={{ whiteSpace: "normal", textAlign: "right", maxWidth: "60%" }}
          >
            {localText}
          </span>
        </div>
        <div className="pc-list-row">
          <span className="pc-list-row-title">Your backup</span>
          <span
            className="pc-list-row-value"
            style={{ whiteSpace: "normal", textAlign: "right", maxWidth: "60%" }}
          >
            {cloudText}
          </span>
        </div>
      </div>

      <p className="pc-pages-meta">
        “Keep both” combines meals, favourites, water, plans and skipped meals without dropping any
        meal, and keeps the newest menu, canteen, profile and settings.
      </p>

      <div className="pc-spacer" />

      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        <Button
          variant="primary"
          disabled={busy}
          onClick={() => onResolve?.("merge")}
        >
          Keep both
        </Button>
        <ButtonRow>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => onResolve?.("cloud")}
          >
            Use my backup
          </Button>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => onResolve?.("local")}
          >
            Use this phone
          </Button>
        </ButtonRow>
        {onCancel && (
          <button
            type="button"
            className="pc-quiet-btn"
            style={{ alignSelf: "center" }}
            disabled={busy}
            onClick={onCancel}
          >
            Decide later
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * AccountScreen — matches docs/storyboard/html/Account.html & Account.png.
 * Discloses exact backed-up fields before sign-up/in and supports SyncConflictPrompt.
 */
export function AccountScreen({
  user = null,
  isSignedIn = false,
  backupConfigured = false,
  freeGeminiConfigured,
  syncStatus = "idle",
  lastSyncedAt = null,
  syncConflict = null,
  syncBusy = false,
  onBack,
  onAuthSuccess,
  onResolveSyncConflict,
  onSyncNow,
  onLogout
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submittingMode, setSubmittingMode] = useState(null); // "signup" | "login" | "logout" | null

  const abortRef = useRef(null);
  const emailId = useId();
  const passwordId = useId();

  const signedIn = Boolean(user) || Boolean(isSignedIn);
  const showFreeGeminiPrivacy =
    typeof freeGeminiConfigured === "boolean"
      ? freeGeminiConfigured
      : Boolean(backupConfigured);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleAuth = async (mode) => {
    if (submittingMode) return;
    const validationError = validateAccountForm({ email, password, mode });
    if (validationError) {
      setError(validationError);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setSubmittingMode(mode);
    setError("");

    try {
      const cleanEmail = email.trim();
      const result =
        mode === "signup"
          ? await signupAccount({ email: cleanEmail, password, signal: controller.signal })
          : await loginAccount({ email: cleanEmail, password, signal: controller.signal });

      if (controller.signal.aborted) return;
      setPassword("");
      setError("");
      onAuthSuccess?.(result?.user || null);
    } catch (err) {
      if (err?.name === "AbortError" || controller.signal.aborted) return;
      setError(getFriendlyAccountError(err, mode));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setSubmittingMode(null);
      }
    }
  };

  const handleFormSubmit = (event) => {
    event.preventDefault();
    handleAuth("signup");
  };

  const handleSignOut = async () => {
    if (submittingMode) return;
    setSubmittingMode("logout");
    setError("");
    try {
      await onLogout?.();
    } catch (err) {
      setError(getFriendlyAccountError(err, "login"));
    } finally {
      setSubmittingMode(null);
    }
  };

  const handleSyncClick = async () => {
    setError("");
    try {
      await onSyncNow?.();
    } catch (err) {
      setError(err?.message || "Could not sync right now. Try again.");
    }
  };

  if (syncConflict) {
    return (
      <ScreenFrame screenKey="account">
        <TopBar onBack={onBack} backLabel="Back" title="Account and backup" />
        <SyncConflictPrompt
          localSummary={syncConflict.localSummary}
          cloudSummary={syncConflict.cloudSummary}
          busy={syncBusy || syncStatus === "syncing"}
          onResolve={(choice) => onResolveSyncConflict?.(choice)}
        />
        <Disclaimer />
      </ScreenFrame>
    );
  }

  if (user) {
    return (
      <ScreenFrame screenKey="account">
        <TopBar onBack={onBack} backLabel="Back" title="Account and backup" />

        <div className="pc-body" style={{ gap: "20px" }}>
          <h1 className="pc-pages-heading-sm">Your backup is on.</h1>

          <div className="pc-list">
            <div className="pc-list-row">
              <span className="pc-list-row-title">Email</span>
              <span
                className="pc-list-row-value"
                style={{ overflowWrap: "anywhere", whiteSpace: "normal", textAlign: "right" }}
              >
                {user.email || user.displayName || "Signed in"}
              </span>
            </div>
            <div className="pc-list-row">
              <span className="pc-list-row-title">Status</span>
              <span className="pc-list-row-value" role="status" aria-live="polite">
                {getSyncStatusText(syncStatus)}
              </span>
            </div>
            <div className="pc-list-row">
              <span className="pc-list-row-title">Last synced</span>
              <span className="pc-list-row-value">{formatLastSyncedText(lastSyncedAt)}</span>
            </div>
          </div>

          <Sentence muted>
            Your weight, height, age, sex, allergies and dislikes never go to Gemini. A copy is in
            your private backup.
          </Sentence>

          {showFreeGeminiPrivacy ? (
            <p className="pc-pages-meta">{FREE_GEMINI_ACCOUNT_PRIVACY_TEXT}</p>
          ) : null}

          {error && (
            <p className="pc-pages-error" role="alert">
              {error}
            </p>
          )}

          <div className="pc-spacer" />

          <ButtonRow>
            <Button
              variant="primary"
              disabled={syncStatus === "syncing" || Boolean(submittingMode)}
              onClick={handleSyncClick}
            >
              {syncStatus === "syncing" ? "Syncing…" : "Sync now"}
            </Button>
            <Button
              variant="secondary"
              disabled={Boolean(submittingMode)}
              onClick={handleSignOut}
            >
              {submittingMode === "logout" ? "Signing out…" : "Sign out"}
            </Button>
          </ButtonRow>
        </div>

        <Disclaimer />
      </ScreenFrame>
    );
  }

  return (
    <ScreenFrame screenKey="account">
      <TopBar onBack={onBack} backLabel="Back" title="Account and backup" />

      <form
        className="pc-body"
        style={{ gap: "20px" }}
        onSubmit={handleFormSubmit}
        noValidate
      >
        <h1 className="pc-pages-heading-sm">Keep your meals if you change phones.</h1>

        <Sentence size="lg">
          {signedIn
            ? "Your weight, height, age, sex, allergies and dislikes never go to Gemini. A copy is in your private backup."
            : "Without an account, your meals and private details stay on this phone and never go to Gemini. With one, a copy is kept in your private backup."}
        </Sentence>

        <div className="pc-pages-section">
          <h2 className="pc-pages-section-title">What is copied to your private backup</h2>
          <p className="pc-pages-meta" style={{ color: "var(--ink)" }}>
            Meals, plans, skipped meals, menu, canteen, favourites, water, your profile (weight,
            height, age and sex), and allergies and dislikes.
          </p>
          <p className="pc-pages-meta">
            None of your private details (weight, height, age, sex, allergies or dislikes) ever go
            to Gemini.
          </p>
          {showFreeGeminiPrivacy ? (
            <p className="pc-pages-meta">{FREE_GEMINI_ACCOUNT_PRIVACY_TEXT}</p>
          ) : null}
        </div>

        <div className="pc-pages-form-stack">
          <label className="pc-field" htmlFor={emailId}>
            Email
            <input
              id={emailId}
              type="email"
              className="pc-input"
              autoComplete="email"
              inputMode="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (error) setError("");
              }}
              required
            />
          </label>

          <label className="pc-field" htmlFor={passwordId}>
            Password
            <input
              id={passwordId}
              type="password"
              className="pc-input"
              autoComplete="current-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (error) setError("");
              }}
              required
            />
          </label>
        </div>

        {error && (
          <p className="pc-pages-error" role="alert">
            {error}
          </p>
        )}

        <div className="pc-spacer" />

        <ButtonRow>
          <Button
            type="submit"
            variant="primary"
            disabled={Boolean(submittingMode)}
          >
            {submittingMode === "signup" ? "Creating…" : "Create account"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={Boolean(submittingMode)}
            onClick={() => handleAuth("login")}
          >
            {submittingMode === "login" ? "Signing in…" : "Sign in"}
          </Button>
        </ButtonRow>
      </form>

      <Disclaimer />
    </ScreenFrame>
  );
}
