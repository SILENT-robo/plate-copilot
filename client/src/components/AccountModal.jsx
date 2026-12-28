import React, { useEffect, useId, useRef, useState } from "react";
import { loginAccount, signupAccount } from "../lib/accountClient.js";
import { AccessibleSheet } from "./AccessibleSheet.jsx";
import { AlertIcon, CloudIcon, UserIcon } from "./Icons.jsx";

function formatLastSynced(lastSyncedAt) {
  if (!lastSyncedAt) return "Not synced yet";
  const date = lastSyncedAt instanceof Date ? lastSyncedAt : new Date(lastSyncedAt);
  if (Number.isNaN(date.getTime())) return "Not synced yet";
  try {
    return date.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit"
    });
  } catch {
    return date.toLocaleTimeString();
  }
}

function getSyncBadgeMeta(syncStatus) {
  switch (syncStatus) {
    case "synced":
      return {
        label: "Synced",
        backgroundColor: "var(--color-bg-success-soft)",
        color: "var(--color-success)",
        borderColor: "#b9e4c7"
      };
    case "syncing":
      return {
        label: "Syncing...",
        backgroundColor: "var(--color-accent-soft)",
        color: "var(--color-accent)",
        borderColor: "#c9dffe"
      };
    case "error":
      return {
        label: "Error",
        backgroundColor: "var(--color-bg-danger-soft)",
        color: "var(--color-danger)",
        borderColor: "#f4b7b4"
      };
    default:
      return {
        label: "Idle",
        backgroundColor: "var(--color-bg-steel-muted)",
        color: "var(--color-text-secondary)",
        borderColor: "var(--color-border-subtle)"
      };
  }
}

function getFriendlyAuthError(err, mode) {
  const code = err?.code || "";
  if (code === "EMAIL_TAKEN" || code === "USER_EXISTS" || err?.status === 409) {
    return "An account with this email already exists. Try signing in instead.";
  }
  if (code === "INVALID_CREDENTIALS" || err?.status === 401) {
    return "Incorrect email or password. Please check and try again.";
  }
  if (code === "NETWORK_ERROR") {
    return "Could not reach the server. Check your connection and try again.";
  }
  if (err?.message && typeof err.message === "string") {
    return err.message;
  }
  return mode === "signup"
    ? "Could not create your account. Please try again."
    : "Could not sign in. Please try again.";
}

export function AccountModal({
  isOpen,
  user = null,
  syncStatus = "idle",
  lastSyncedAt = null,
  onClose,
  onAuthSuccess,
  onLogout,
  onSyncNow
}) {
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const abortRef = useRef(null);
  const emailId = useId();
  const passwordId = useId();
  const nameId = useId();

  useEffect(() => {
    if (!isOpen) {
      abortRef.current?.abort();
      abortRef.current = null;
      setError("");
      setIsSubmitting(false);
    }
  }, [isOpen]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const switchMode = (nextMode) => {
    if (nextMode === mode) return;
    abortRef.current?.abort();
    setMode(nextMode);
    setError("");
    setIsSubmitting(false);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (isSubmitting) return;

    const cleanEmail = email.trim();
    const cleanName = displayName.trim();

    if (!cleanEmail) {
      setError("Please enter your email address.");
      return;
    }
    if (!password) {
      setError("Please enter your password.");
      return;
    }
    if (mode === "signup" && password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsSubmitting(true);
    setError("");

    try {
      const result =
        mode === "signup"
          ? await signupAccount({
              email: cleanEmail,
              password,
              displayName: cleanName || undefined,
              signal: controller.signal
            })
          : await loginAccount({
              email: cleanEmail,
              password,
              signal: controller.signal
            });

      if (controller.signal.aborted) return;

      setPassword("");
      setError("");
      onAuthSuccess?.(result?.user || null);
      onClose?.();
    } catch (err) {
      if (err?.name === "AbortError" || controller.signal.aborted) return;
      setError(getFriendlyAuthError(err, mode));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setIsSubmitting(false);
      }
    }
  };

  const handleLogoutClick = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setError("");
    try {
      await onLogout?.();
    } catch (err) {
      setError(err?.message || "Could not sign out. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const badge = getSyncBadgeMeta(syncStatus);
  const displayLabel = user?.displayName || user?.email || "Account";

  return (
    <AccessibleSheet
      isOpen={isOpen}
      onClose={onClose}
      title={user ? "Account & cloud sync" : mode === "signup" ? "Create account" : "Sign in"}
      subtitle={
        user
          ? "Optional cloud sync for your meals, plans, and workouts."
          : "Sync across devices or keep using guest mode on this device."
      }
    >
      {user ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "12px",
              padding: "14px",
              borderRadius: "var(--radius-md)",
              border: "1px solid var(--color-border-subtle)",
              backgroundColor: "var(--color-bg-muted)",
              flexWrap: "wrap"
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0, flex: 1 }}>
              <span
                style={{
                  width: "40px",
                  height: "40px",
                  borderRadius: "50%",
                  backgroundColor: "var(--color-accent-soft)",
                  color: "var(--color-accent)",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0
                }}
                aria-hidden="true"
              >
                <UserIcon size={20} />
              </span>
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontSize: "var(--text-base)",
                    fontWeight: 800,
                    color: "var(--color-text-primary)",
                    overflowWrap: "anywhere"
                  }}
                >
                  {displayLabel}
                </div>
                {user.displayName && user.email && (
                  <div
                    style={{
                      fontSize: "var(--text-xs)",
                      color: "var(--color-text-secondary)",
                      overflowWrap: "anywhere"
                    }}
                  >
                    {user.email}
                  </div>
                )}
              </div>
            </div>

            <span
              role="status"
              aria-live="polite"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "5px",
                padding: "4px 10px",
                borderRadius: "var(--radius-pill)",
                border: `1px solid ${badge.borderColor}`,
                backgroundColor: badge.backgroundColor,
                color: badge.color,
                fontSize: "var(--text-xs)",
                fontWeight: 800,
                whiteSpace: "nowrap"
              }}
            >
              <CloudIcon size={14} />
              <span>{badge.label}</span>
            </span>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "8px",
              padding: "10px 12px",
              borderRadius: "var(--radius-sm)",
              border: "1px solid var(--color-border-subtle)",
              backgroundColor: "var(--color-bg-surface)",
              fontSize: "var(--text-sm)"
            }}
          >
            <span style={{ color: "var(--color-text-secondary)", fontWeight: 600 }}>Last synced</span>
            <span className="num" style={{ color: "var(--color-text-primary)", fontWeight: 700 }}>
              {formatLastSynced(lastSyncedAt)}
            </span>
          </div>

          <p
            style={{
              margin: 0,
              fontSize: "var(--text-xs)",
              color: "var(--color-text-secondary)",
              lineHeight: 1.45
            }}
          >
            Your weight, height, age, sex, BMI, weight history, and notes always stay strictly on
            this device.
          </p>

          {error && (
            <div className="notice notice-error" role="alert" style={{ marginBottom: 0 }}>
              <div className="notice-body">
                <AlertIcon size={18} />
                <span>{error}</span>
              </div>
            </div>
          )}

          <div style={{ display: "grid", gap: "8px", marginTop: "4px" }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={syncStatus === "syncing" || isSubmitting}
              onClick={() => onSyncNow?.()}
              style={{ width: "100%", minHeight: "44px" }}
            >
              <CloudIcon size={18} />
              <span>{syncStatus === "syncing" ? "Syncing..." : "Sync now"}</span>
            </button>

            <button
              type="button"
              className="btn btn-danger-outline"
              disabled={isSubmitting}
              onClick={handleLogoutClick}
              style={{ width: "100%", minHeight: "44px" }}
            >
              Sign out
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div
            role="tablist"
            aria-label="Account mode"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
              gap: "4px",
              padding: "4px",
              borderRadius: "var(--radius-md)",
              backgroundColor: "var(--color-bg-steel-muted)",
              border: "1px solid var(--color-border-subtle)"
            }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              onClick={() => switchMode("login")}
              style={{
                minHeight: "44px",
                border: 0,
                borderRadius: "var(--radius-sm)",
                backgroundColor: mode === "login" ? "var(--color-bg-surface)" : "transparent",
                color: mode === "login" ? "var(--color-accent)" : "var(--color-text-secondary)",
                fontWeight: mode === "login" ? 800 : 600,
                fontSize: "var(--text-sm)",
                boxShadow: mode === "login" ? "var(--shadow-card)" : "none"
              }}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "signup"}
              onClick={() => switchMode("signup")}
              style={{
                minHeight: "44px",
                border: 0,
                borderRadius: "var(--radius-sm)",
                backgroundColor: mode === "signup" ? "var(--color-bg-surface)" : "transparent",
                color: mode === "signup" ? "var(--color-accent)" : "var(--color-text-secondary)",
                fontWeight: mode === "signup" ? 800 : 600,
                fontSize: "var(--text-sm)",
                boxShadow: mode === "signup" ? "var(--shadow-card)" : "none"
              }}
            >
              Create account
            </button>
          </div>

          <form onSubmit={handleSubmit} noValidate style={{ display: "flex", flexDirection: "column" }}>
            {mode === "signup" && (
              <div className="modal-field">
                <label
                  htmlFor={nameId}
                  style={{ fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--color-text-primary)" }}
                >
                  Display name <span style={{ color: "var(--color-text-secondary)", fontWeight: 500 }}>(optional)</span>
                </label>
                <input
                  id={nameId}
                  type="text"
                  className="modal-input"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  autoComplete="name"
                  placeholder="How should we greet you?"
                  maxLength={60}
                />
              </div>
            )}

            <div className="modal-field">
              <label
                htmlFor={emailId}
                style={{ fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--color-text-primary)" }}
              >
                Email
              </label>
              <input
                id={emailId}
                type="email"
                className="modal-input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                inputMode="email"
                placeholder="you@example.com"
                required
              />
            </div>

            <div className="modal-field">
              <label
                htmlFor={passwordId}
                style={{ fontSize: "var(--text-sm)", fontWeight: 700, color: "var(--color-text-primary)" }}
              >
                Password
              </label>
              <input
                id={passwordId}
                type="password"
                className="modal-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                placeholder={mode === "signup" ? "At least 8 characters" : "Enter your password"}
                minLength={mode === "signup" ? 8 : undefined}
                required
              />
              {mode === "signup" && (
                <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-secondary)" }}>
                  Use at least 8 characters.
                </span>
              )}
            </div>

            {error && (
              <div className="notice notice-error" role="alert" style={{ marginBottom: "12px" }}>
                <div className="notice-body">
                  <AlertIcon size={18} />
                  <span>{error}</span>
                </div>
              </div>
            )}

            <div style={{ display: "grid", gap: "8px" }}>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={isSubmitting}
                style={{ width: "100%", minHeight: "44px" }}
              >
                {isSubmitting
                  ? mode === "signup"
                    ? "Creating account..."
                    : "Signing in..."
                  : mode === "signup"
                    ? "Create account"
                    : "Sign in"}
              </button>

              <button
                type="button"
                className="btn btn-secondary"
                disabled={isSubmitting}
                onClick={() => onClose?.()}
                style={{ width: "100%", minHeight: "44px" }}
              >
                Continue as guest
              </button>
            </div>
          </form>

          <p
            style={{
              margin: 0,
              fontSize: "var(--text-xs)",
              color: "var(--color-text-secondary)",
              textAlign: "center",
              lineHeight: 1.4
            }}
          >
            Weight, height, age, sex, BMI, weight history, and personal notes never leave your
            browser.
          </p>
        </div>
      )}
    </AccessibleSheet>
  );
}
