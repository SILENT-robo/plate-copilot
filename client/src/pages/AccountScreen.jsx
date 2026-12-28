import React, { useEffect, useId, useRef, useState } from "react";
import { loginAccount, signupAccount } from "../lib/accountClient.js";
import { Button, ButtonRow, Disclaimer, ScreenFrame, Sentence, TopBar } from "../ui/index.js";
import {
  formatLastSyncedText,
  getFriendlyAccountError,
  getSyncStatusText,
  validateAccountForm
} from "./pagesHelpers.js";
import "./pages.css";

/**
 * AccountScreen — matches docs/storyboard/html/Account.html & Account.png exactly.
 * Uses real auth calls via client/src/lib/accountClient.js.
 */
export function AccountScreen({
  user = null,
  syncStatus = "idle",
  lastSyncedAt = null,
  onBack,
  onAuthSuccess,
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

  if (user) {
    return (
      <ScreenFrame screenKey="account">
        <TopBar onBack={onBack} backLabel="Back" title="Account and backup" />

        <div className="pc-body" style={{ gap: "20px" }}>
          <h1 className="pc-pages-heading-sm">Your backup is on.</h1>

          <div className="pc-list">
            <div className="pc-list-row">
              <span className="pc-list-row-title">Email</span>
              <span className="pc-list-row-value" style={{ overflowWrap: "anywhere", whiteSpace: "normal", textAlign: "right" }}>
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
            Weight, height, age, sex, allergies and notes stay on this phone and never go to Gemini.
          </Sentence>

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
          Without an account, everything stays on this phone. With one, a copy is kept in your
          private backup.
        </Sentence>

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
