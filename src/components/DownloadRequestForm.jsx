import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import Ic from "./wd/Icons";
import { download_request_endpoint } from "../api/endpoints";
import { currentPath, signinPath } from "../utils/returnTo";

const STORAGE_KEY = "odp.downloadForm";
const EMPTY = { name: "", email: "", organisation: "", purpose: "" };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Details from an earlier form on this page, so a second download is one click.
let sessionDetails = null;

function savedDetails() {
  if (sessionDetails) return { ...sessionDetails, remember: false };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        name: String(parsed.name || ""),
        email: String(parsed.email || ""),
        organisation: String(parsed.organisation || ""),
        purpose: String(parsed.purpose || ""),
        remember: true,
      };
    }
  } catch {
    // Storage can be blocked; the form simply starts empty.
  }
  return { ...EMPTY, remember: false };
}

function keepDetails(details, remember) {
  sessionDetails = { ...details };
  try {
    if (remember) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(details));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

/** For tests: forget details kept in memory. */
export function resetDownloadFormMemory() {
  sessionDetails = null;
}

function validate(values) {
  const errors = {};
  if (!values.name.trim()) errors.name = "Enter your name.";
  if (!values.email.trim()) errors.email = "Enter your email address.";
  else if (!EMAIL_RE.test(values.email.trim())) errors.email = "Enter a valid email address.";
  if (!values.organisation.trim()) errors.organisation = "Enter your organisation, or “Independent”.";
  if (!values.purpose.trim()) errors.purpose = "Tell the dataset owners how you will use the data.";
  return errors;
}

/**
 * The form someone who is not signed in fills in before downloading a
 * public dataset or file. On submit it stores the form and hands back its ID,
 * which the download call sends as download_request_id.
 */
export function DownloadRequestModal({ target, onDone, onCancel }) {
  const uid = useId();
  const [values, setValues] = useState(() => {
    const { remember, ...rest } = savedDetails();
    return rest;
  });
  const [remember, setRemember] = useState(() => savedDetails().remember);
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const firstRef = useRef(null);
  const previousFocus = useRef(null);

  useEffect(() => {
    previousFocus.current = document.activeElement;
    firstRef.current?.focus();
    return () => {
      const el = previousFocus.current;
      if (el && typeof el.focus === "function") el.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape" && !submitting) onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel, submitting]);

  const set = (field) => (e) => {
    setValues((v) => ({ ...v, [field]: e.target.value }));
    if (errors[field]) setErrors((er) => ({ ...er, [field]: undefined }));
  };

  const submit = async (e) => {
    e.preventDefault();
    const found = validate(values);
    setErrors(found);
    if (Object.keys(found).length) return;
    setSubmitting(true);
    setServerError("");
    const details = {
      name: values.name.trim(),
      email: values.email.trim(),
      organisation: values.organisation.trim(),
      purpose: values.purpose.trim(),
    };
    try {
      const body = { ...details };
      if (target.datasetId) body.dataset_id = target.datasetId;
      if (target.fileId) body.file_id = target.fileId;
      const res = await fetch(download_request_endpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.download_request_id) {
        let msg = "The form could not be saved. Please try again.";
        if (res.status === 422) msg = "Please check the details and try again.";
        else if (typeof data.detail === "string") msg = data.detail;
        throw new Error(msg);
      }
      keepDetails(details, remember);
      onDone(data.download_request_id);
    } catch (err) {
      setServerError(err.message || "The form could not be saved. Please try again.");
      setSubmitting(false);
    }
  };

  const field = (name, label, input) => (
    <div className="field">
      <label htmlFor={`${uid}-${name}`}>{label}</label>
      {input}
      {errors[name] && (
        <span className="err" id={`${uid}-${name}-err`}>
          {errors[name]}
        </span>
      )}
    </div>
  );
  const aria = (name) => ({
    id: `${uid}-${name}`,
    "aria-invalid": errors[name] ? "true" : undefined,
    "aria-describedby": errors[name] ? `${uid}-${name}-err` : undefined,
  });

  return (
    <div
      className="cmdk-overlay show"
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${uid}-title`}
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onCancel();
      }}
    >
      <div className="modal-card dl-form-card">
        <form onSubmit={submit} noValidate>
          <div className="modal-head">
            <h3 id={`${uid}-title`}>Before you download</h3>
            <p>
              {target.fileId ? "File: " : "Dataset: "}
              <strong>{target.title || "Untitled"}</strong>
            </p>
          </div>
          <div className="modal-body">
            <p className="dl-signin">
              Already have an account?{" "}
              <a href={signinPath(currentPath())}>Sign in</a> to download without this form.
              You&rsquo;ll come back to this page.
            </p>
            {serverError && (
              <div className="form-note err" role="alert">
                <span>{serverError}</span>
              </div>
            )}
            <div className="field-row">
              {field(
                "name",
                "Name",
                <input
                  ref={firstRef}
                  type="text"
                  autoComplete="name"
                  maxLength={200}
                  value={values.name}
                  onChange={set("name")}
                  {...aria("name")}
                />
              )}
              {field(
                "email",
                "Email address",
                <input
                  type="email"
                  autoComplete="email"
                  maxLength={320}
                  value={values.email}
                  onChange={set("email")}
                  {...aria("email")}
                />
              )}
            </div>
            {field(
              "organisation",
              "Organisation",
              <input
                type="text"
                autoComplete="organization"
                maxLength={255}
                value={values.organisation}
                onChange={set("organisation")}
                {...aria("organisation")}
              />
            )}
            {field(
              "purpose",
              "Purpose",
              <textarea
                rows={3}
                maxLength={1000}
                placeholder="For example: research on groundwater recharge in Bengaluru"
                value={values.purpose}
                onChange={set("purpose")}
                {...aria("purpose")}
              />
            )}
            <label className="dl-remember">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
              />
              Remember my details on this device
            </label>
            
          </div>
          <div className="modal-foot">
            <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={submitting}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              <Ic name="dl" size={15} sw={2} />
              {submitting ? "Saving…" : "Continue to download"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/**
 * Ask a visitor who is not signed in for the download form.
 * `askForDownloadForm({ datasetId, fileId, title })` resolves with the form
 * ID, or null if they cancel. Render `downloadFormModal` somewhere in the page.
 */
export function useDownloadForm() {
  const [pending, setPending] = useState(null);

  const askForDownloadForm = useCallback(
    (target) =>
      new Promise((resolve) => {
        setPending({ target, resolve });
      }),
    []
  );

  const finish = (id) => {
    pending?.resolve(id);
    setPending(null);
  };

  const downloadFormModal = pending ? (
    <DownloadRequestModal
      target={pending.target}
      onDone={(id) => finish(id)}
      onCancel={() => finish(null)}
    />
  ) : null;

  return { askForDownloadForm, downloadFormModal };
}
