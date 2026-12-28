import React, { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import {
    create_upload_job_endpoint,
    complete_upload_job_endpoint,
    create_dataset_endpoint,
    add_files_url_endpoint,
    organization_by_id_endpoint,
} from "../api/endpoints";
import { requestAndUploadFile } from "../api/s3Upload";
import { createRateMeter, describeProgress } from "../api/uploadRate";
import { findExistingFiles } from "../api/fileCheck";
import FileAccordionList from "../components/FileAccordionList";
import HelpTooltip from "../components/HelpTooltip";
import Ic from "../components/wd/Icons";
import { splitFilename, storedFilename } from "../utils/filenames";
import TagMultiSelect from "../components/wd/TagMultiSelect";
import {
    AVAILABILITY_OPTIONS,
    AVAILABILITY_PUBLIC,
} from "../constants/availability";

const INVALID_CHARS = /[<>"'&;()]/;
const INVALID_CHARS_G = /[<>"'&;()]/g;

// Textarea that grows to fit its content as the user types.
function AutoTextarea({ value, minRows = 2, onChange, ...rest }) {
    const ref = useRef(null);
    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        el.style.height = "auto";
        el.style.height = `${el.scrollHeight}px`;
    }, [value]);
    return (
        <textarea
            ref={ref}
            rows={minRows}
            value={value}
            onChange={onChange}
            className="autogrow"
            {...rest}
        />
    );
}

function CreateDataset() {
    const navigate = useNavigate();
    const { user, verifyUser } = useAuth();
    const [searchParams, setSearchParams] = useSearchParams();

    const [orgPrivate, setOrgPrivate] = useState(false);
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [progress, setProgress] = useState(0);
    const [uploadStats, setUploadStats] = useState(null);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState(false);

    // Dataset-level state
    const [title, setTitle] = useState("");
    const [datasetDescription, setDatasetDescription] = useState("");
    const [tags, setTags] = useState([]);
    const [availability, setAvailability] = useState(AVAILABILITY_PUBLIC);

    // Per-file state
    const [files, setFiles] = useState([]);
    const [dragging, setDragging] = useState(false);

    // Accordion: every newly added file starts open.
    const [openKeys, setOpenKeys] = useState(() => new Set());

    // Wizard step: 1 = dataset details, 2 = attribution, coverage & files.
    const [step, setStep] = useState(1);
    // Show validation messages inside the cards after a failed step/submit.
    const [showErrors, setShowErrors] = useState(false);

    // Dataset-level validation flags
    const [titleError, setTitleError] = useState(false);
    // Dataset description allows all characters (backend sanitises).

    // Ensure auth and populate query params with userId and organization
    useEffect(() => {
        const init = async () => {
            try {
                const userData = await verifyUser();
                if (!userData) {
                    navigate("/signin");
                    return;
                }
                const qp = new URLSearchParams(searchParams);
                let updated = false;
                if (qp.get("userId") !== userData.id) {
                    qp.set("userId", userData.id);
                    updated = true;
                }
                if (qp.get("organization") !== userData.organization) {
                    qp.set("organization", userData.organization);
                    updated = true;
                }
                if (updated) {
                    setSearchParams(qp);
                }

                if (userData.organization) {
                    const resp = await fetch(
                        organization_by_id_endpoint(userData.organization),
                        { credentials: "include" }
                    );
                    if (resp.ok) {
                        const data = await resp.json();
                        setOrgPrivate(Boolean(data.private));
                    } else {
                        setOrgPrivate(false);
                    }
                }
            } catch (e) {
                navigate("/signin");
                return;
            } finally {
                setLoading(false);
            }
        };
        init();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const constrained = (v, max) => (v || "").slice(0, max);

    const toFileEntry = (f) => {
        const { basename, extension } = splitFilename(f.name);
        const nameWithExt = (
            storedFilename(basename, extension) || f.name
        ).replace(INVALID_CHARS_G, "");
        return {
            key: `${f.name}-${f.size}-${f.lastModified}`,
            file: f,
            basename: basename.slice(0, 180),
            extension: extension.slice(0, 20),
            title: nameWithExt.slice(0, 200),
            description: "",
            format: extension.replace(INVALID_CHARS_G, "").slice(0, 20),
            provenance: "",
            source: "",
            permissions: "CC BY: Attribution",
            citeAs: "",
            groundtruthed: "no",
            temporalFrom: "",
            temporalTo: "",
            duration: 0,
            geography: "",
            errors: {},
            status: "",
            statusMessage: "",
        };
    };

    const addFiles = (picked) => {
        if (!picked.length) return;
        const incoming = picked.map((f) => toFileEntry(f));
        setFiles((prev) => {
            const next = [...prev];
            incoming.forEach((entry) => {
                if (!next.some((x) => x.key === entry.key)) next.push(entry);
            });
            return next;
        });
        setOpenKeys((prev) => {
            const next = new Set(prev);
            incoming.forEach((entry) => next.add(entry.key));
            return next;
        });
        findExistingFiles(incoming).then((found) => {
            if (!found.size) return;
            setFiles((prev) =>
                prev.map((item) =>
                    found.has(item.key)
                        ? { ...item, conflict: found.get(item.key) }
                        : item
                )
            );
        });
    };

    const handleFileChange = (e) => {
        const picked = e.target.files ? Array.from(e.target.files) : [];
        addFiles(picked);
        e.target.value = "";
    };

    const handleDrop = (e) => {
        e.preventDefault();
        setDragging(false);
        const picked = e.dataTransfer?.files
            ? Array.from(e.dataTransfer.files)
            : [];
        addFiles(picked);
    };

    // Plain per-file field update (no special-character filtering).
    const updateFileEntry = (key, field, value) => {
        setFiles((prev) =>
            prev.map((item) =>
                item.key === key ? { ...item, [field]: value } : item
            )
        );
    };

    // Per-file text update that strips blocked characters and flags the field.
    const updateFileText = (key, field, value, max) => {
        const bad = INVALID_CHARS.test(value);
        const cleaned = bad ? value.replace(INVALID_CHARS_G, "") : value;
        setFiles((prev) =>
            prev.map((item) =>
                item.key === key
                    ? {
                          ...item,
                          [field]: constrained(cleaned, max),
                          errors: { ...item.errors, [field]: bad },
                      }
                    : item
            )
        );
    };

    const removeFileEntry = (key) => {
        setFiles((prev) => prev.filter((item) => item.key !== key));
        setOpenKeys((prev) => {
            const next = new Set(prev);
            next.delete(key);
            return next;
        });
    };

    const toggleOpen = (key) => {
        setOpenKeys((prev) => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });
    };

    // Dataset-level special-character validation helper.
    const validateAndFilterSpecialChars = (
        value,
        setValue,
        setErrorFlag,
        maxLength
    ) => {
        const bad = INVALID_CHARS.test(value);
        if (bad) {
            setValue(constrained(value.replace(INVALID_CHARS_G, ""), maxLength));
            setErrorFlag(true);
        } else {
            setValue(constrained(value, maxLength));
            setErrorFlag(false);
        }
    };

    // Step 1 is complete once the folder has a title and at least one tag.
    const step1Complete = () => Boolean(title.trim() && tags.length);

    const goToStep2 = () => {
        setError("");
        if (!title.trim() || !tags.length) {
            setShowErrors(true);
            window.scrollTo({ top: 0, behavior: "smooth" });
            return;
        }
        setShowErrors(false);
        setStep(2);
        window.scrollTo({ top: 0, behavior: "smooth" });
    };

    const goToStep = (target) => {
        if (target === 2 && !step1Complete()) {
            goToStep2();
            return;
        }
        setError("");
        setStep(target);
        window.scrollTo({ top: 0, behavior: "smooth" });
    };

    // Fields every file must carry before the dataset can be published.
    const fileMissing = (item) => {
        const missing = [];
        if (!storedFilename(item.basename, item.extension)) missing.push("File name");
        if (!item.title.trim()) missing.push("File title");
        if (
            item.temporalFrom &&
            item.temporalTo &&
            item.temporalFrom > item.temporalTo
        )
            missing.push("Temporal coverage (from must not be after to)");
        if (
            item.duration === "" ||
            item.duration === null ||
            isNaN(Number(item.duration))
        )
            missing.push("Duration (years)");
        return missing;
    };

    // Per-file validation summary (only files with something missing).
    const getFileErrors = () =>
        files
            .map((item) => ({
                key: item.key,
                name: item.title.trim() || item.file.name,
                missing: fileMissing(item),
            }))
            .filter((f) => f.missing.length > 0);

    const onSubmit = async (e) => {
        e.preventDefault();
        setError("");
        setSuccess(false);
        if (!user) {
            navigate("/signin");
            return;
        }
        // Title and tags belong to step 1; send the user back if missing.
        if (!title.trim() || !tags.length) {
            setShowErrors(true);
            setStep(1);
            window.scrollTo({ top: 0, behavior: "smooth" });
            return;
        }
        if (files.some((item) => item.conflict)) {
            setShowErrors(true);
            setError(
                "Some files are already uploaded in other datasets. Remove them before publishing."
            );
            window.scrollTo({ top: 0, behavior: "smooth" });
            return;
        }
        const fileErrs = getFileErrors();
        if (!files.length || fileErrs.length) {
            setShowErrors(true);
            if (fileErrs.length) {
                setOpenKeys((prev) => new Set(prev).add(fileErrs[0].key));
            }
            window.scrollTo({ top: 0, behavior: "smooth" });
            return;
        }

        try {
            setSubmitting(true);
            setProgress(0);

            // 1) Create upload job
            const uploadJobResp = await fetch(create_upload_job_endpoint, {
                method: "POST",
                credentials: "include",
            });
            if (!uploadJobResp.ok) {
                const txt = await uploadJobResp.text();
                if (uploadJobResp.status === 401) {
                    throw new Error("Your session has expired. Please sign in again, then upload the files.");
                }
                throw new Error(`Failed to create upload job: ${txt}`);
            }
            const uploadJobData = await uploadJobResp.json();
            const jobId = uploadJobData.job_id;
            if (!jobId) {
                throw new Error("Upload job ID missing in response.");
            }

            // 2) Stage dataset metadata using job_id
            const datasetForm = new FormData();
            datasetForm.append("title", constrained(title, 200));
            datasetForm.append(
                "description",
                constrained(datasetDescription, 2000)
            );
            datasetForm.append(
                "availability",
                String(orgPrivate ? availability : AVAILABILITY_PUBLIC)
            );
            datasetForm.append("job_id", jobId);
            if (tags.length) {
                tags.forEach((tag) => {
                    datasetForm.append("tags", tag);
                });
            }

            const createResp = await fetch(create_dataset_endpoint, {
                method: "POST",
                body: datasetForm,
                credentials: "include",
            });
            if (!createResp.ok) {
                const txt = await createResp.text();
                throw new Error(`Create dataset failed: ${txt}`);
            }
            const datasetResult = await createResp.json();
            const datasetId = datasetResult.dataset_id;
            const datasetJobId = datasetResult.job_id || jobId;
            if (!datasetId) {
                throw new Error("Dataset ID not found in response.");
            }

            // 3) Upload every file with its own metadata
            const totalBytes = files.reduce(
                (sum, item) => sum + (item.file.size || 0),
                0
            );
            let uploadedBytes = 0;
            const rateMeter = Object.assign(createRateMeter(), { shownAt: 0 });
            setUploadStats(null);
            for (const item of files) {
                const priorBytes = uploadedBytes;
                let fileId;
                try {
                    ({ fileId } = await requestAndUploadFile({
                    jobId: datasetJobId,
                    file: item.file,
                    filename: storedFilename(item.basename, item.extension),
                    onProgress: (pct, loaded) => {
                        const current = Number.isFinite(loaded)
                            ? loaded
                            : (item.file.size || 0) * (pct / 100);
                        const sent = priorBytes + current;
                        const overall = totalBytes
                            ? Math.round((sent / totalBytes) * 100)
                            : pct;
                        setProgress(Math.min(99, overall));
                        rateMeter.push(sent);
                        const now = Date.now();
                        if (now - rateMeter.shownAt > 1000) {
                            rateMeter.shownAt = now;
                            setUploadStats({
                                rate: rateMeter.bytesPerSecond(),
                                remaining: totalBytes - sent,
                            });
                        }
                    },
                    }));
                } catch (err) {
                    if (err.status === 409 && err.conflict) {
                        setFiles((prev) =>
                            prev.map((x) =>
                                x.key === item.key
                                    ? { ...x, conflict: err.conflict }
                                    : x
                            )
                        );
                        setShowErrors(true);
                        throw new Error(
                            `${item.file.name}: This file is already uploaded in some dataset.`
                        );
                    }
                    throw err;
                }

                const addFileForm = new FormData();
                addFileForm.append("job_id", datasetJobId);
                addFileForm.append("file_id", fileId);
                addFileForm.append(
                    "file_title",
                    constrained(
                        storedFilename(item.basename, item.extension) || item.title,
                        200
                    )
                );
                addFileForm.append(
                    "file_description",
                    constrained(item.description, 1000)
                );
                addFileForm.append("file_format", constrained(item.format, 20));
                addFileForm.append("dataset_id", datasetId);
                if (item.groundtruthed === "yes")
                    addFileForm.append("groundtruthed", "true");
                addFileForm.append("provenance", constrained(item.provenance, 125));
                addFileForm.append("source", constrained(item.source, 1000));
                addFileForm.append("cite_as", constrained(item.citeAs, 1500));
                addFileForm.append(
                    "permissions",
                    constrained(item.permissions, 1000)
                );
                addFileForm.append("duration", String(item.duration || 0));
                if (item.temporalFrom)
                    addFileForm.append("temporal_from", item.temporalFrom);
                if (item.temporalTo)
                    addFileForm.append("temporal_to", item.temporalTo);
                if (item.geography) {
                    addFileForm.append(
                        "geography",
                        constrained(item.geography, 2000)
                    );
                }

                const addFileResp = await fetch(add_files_url_endpoint, {
                    method: "POST",
                    body: addFileForm,
                    credentials: "include",
                });
                if (!addFileResp.ok) {
                    const txt = await addFileResp.text();
                    throw new Error(`Failed to add file: ${txt}`);
                }
                await addFileResp.json();
                uploadedBytes += item.file.size || 0;
            }

            // 4) Complete upload job
            const completeResp = await fetch(
                `${complete_upload_job_endpoint}?job_id=${encodeURIComponent(
                    datasetJobId
                )}`,
                {
                    method: "POST",
                    credentials: "include",
                }
            );
            if (!completeResp.ok) {
                const txt = await completeResp.text();
                throw new Error(`Failed to complete upload job: ${txt}`);
            }
            const completeData = await completeResp.json();
            const fileSaveFailed = (completeData.events || []).some((ev) =>
                Object.values(ev).includes("failed")
            );
            if (
                completeData.status === "completed_with_errors" ||
                fileSaveFailed
            ) {
                throw new Error(
                    "The dataset was created, but a file could not be saved. Open the dataset and add the file again."
                );
            }

            setProgress(100);
            setSuccess(true);
        } catch (err) {
            console.error(err);
            setError(err.message || "Unexpected error");
        } finally {
            setSubmitting(false);
        }
    };

    const invalidCharsNote = (
        <span className="err">
            No special characters &lt; &gt; " ' &amp; ; ( )
        </span>
    );

    if (loading) {
        return (
            <div className="page">
                <div
                    className="wrap"
                    style={{ maxWidth: 860, padding: "48px 0 88px" }}
                >
                    <div className="empty">
                        <p>Loading…</p>
                    </div>
                </div>
            </div>
        );
    }

    if (!user) return null;

    if (success) {
        return (
            <div className="page">
                <div
                    className="wrap"
                    style={{ maxWidth: 560, padding: "72px 0 88px" }}
                >
                    <div className="auth-card" style={{ textAlign: "center" }}>
                        <div
                            style={{
                                width: 56,
                                height: 56,
                                borderRadius: "50%",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                margin: "0 auto 18px",
                                color: "var(--green)",
                                background: "var(--green-soft)",
                                border: "1px solid var(--green-line)",
                            }}
                        >
                            <Ic name="check" size={26} sw={2.4} />
                        </div>
                        <span className="eyebrow">Datasets</span>
                        <h1 className="display" style={{ marginTop: 6 }}>
                            Dataset submitted
                        </h1>
                        <p
                            className="auth-sub"
                            style={{ maxWidth: "42ch", margin: "8px auto 0" }}
                        >
                            Your dataset was uploaded successfully. It is being
                            processed and will appear in your dashboard shortly.
                        </p>
                        <div
                            style={{
                                marginTop: 24,
                                display: "flex",
                                gap: 10,
                                justifyContent: "center",
                                flexWrap: "wrap",
                            }}
                        >
                            <button
                                type="button"
                                className="btn btn-primary"
                                onClick={() => navigate("/dashboard")}
                            >
                                Go to dashboard
                            </button>
                            <button
                                type="button"
                                className="btn btn-ghost"
                                onClick={() => window.location.reload()}
                            >
                                Publish another
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    const fileErrs = showErrors ? getFileErrors() : [];

    return (
        <div className="page">
            <div className="wrap ds-form" style={{ padding: "48px 0 88px" }}>
                {/* <span className="eyebrow">Datasets</span> */}
                <div className="section-head" style={{ marginTop: 4 }}>
                    <div>
                        <h2 className="section-title">Publish a dataset</h2>
                        <p
                            className="muted"
                            style={{ marginTop: 6, maxWidth: "100ch" }}
                        >
                            A dataset is a folder for any number of files. Set
                            the folder details, drag in your files, then record
                            where each file came from and what it covers. Every
                            file keeps its own attribution and coverage.
                        </p>
                    </div>
                </div>

                <form onSubmit={onSubmit} style={{ marginTop: 22 }}>
                    {/* Horizontal stepper */}
                    {/* <div className="stepper" role="tablist">
                        <button
                            type="button"
                            role="tab"
                            aria-selected={step === 1}
                            className={
                                "step-item" +
                                (step === 1 ? " active" : "") +
                                (step > 1 ? " done" : "")
                            }
                            onClick={() => goToStep(1)}
                        >
                            <span className="step-dot">
                                {step > 1 ? (
                                    <Ic name="check" size={14} sw={3} />
                                ) : (
                                    "1"
                                )}
                            </span>
                            <span className="step-text">
                                <b>Dataset details</b>
                                <small>Title, tags, visibility</small>
                            </span>
                        </button>
                        <span className="step-bar" aria-hidden="true" />
                        <button
                            type="button"
                            role="tab"
                            aria-selected={step === 2}
                            className={
                                "step-item" + (step === 2 ? " active" : "")
                            }
                            onClick={() => goToStep(2)}
                        >
                            <span className="step-dot">2</span>
                            <span className="step-text">
                                <b>Attribution &amp; coverage</b>
                                <small>Shared metadata &amp; files</small>
                            </span>
                        </button>
                    </div> */}

                    {/* Step 1 — Dataset details */}
                    {step === 1 && (
                        <div className="form-section">
                            <div className="fs-head">
                                <div>
                                    <h3>Dataset details</h3>
                                    <p>
                                        Folder title, description, tags, and who
                                        can see it.
                                    </p>
                                </div>
                            </div>

                            {showErrors &&
                                (!title.trim() || !tags.length) && (
                                    <div className="form-note err">
                                        {!title.trim() && (
                                            <span>
                                                Dataset title is required.
                                            </span>
                                        )}
                                        {!tags.length && (
                                            <span>
                                                At least one tag is required.
                                            </span>
                                        )}
                                    </div>
                                )}

                            <div className="field">
                                <label>
                                    Dataset title{" "}
                                    <span className="req">(required)</span>
                                    <HelpTooltip
                                        text="Name of the dataset. For example: Bangalore Rainfall Data would be the dataset, and you can add several files by year under that title."
                                        id="tooltip-dataset-title"
                                    />
                                </label>
                                <input
                                    type="text"
                                    value={title}
                                    onChange={(e) =>
                                        validateAndFilterSpecialChars(
                                            e.target.value,
                                            setTitle,
                                            setTitleError,
                                            200
                                        )
                                    }
                                    required
                                />
                                {titleError && invalidCharsNote}
                            </div>

                            <div className="field">
                                <label>
                                    Dataset description
                                    <HelpTooltip
                                        text="What does the dataset contain?"
                                        id="tooltip-dataset-description"
                                    />
                                </label>
                                <AutoTextarea
                                    minRows={3}
                                    value={datasetDescription}
                                    onChange={(e) =>
                                        setDatasetDescription(
                                            e.target.value.slice(0, 2000)
                                        )
                                    }
                                />
                            </div>

                            <div className="field-row">
                                <div className="field">
                                    <label>
                                        Tags{" "}
                                        <span className="req">(required)</span>
                                        <HelpTooltip
                                            text="Search existing tags as you type. If none fit, add a custom tag (it will be grouped under topic NA)."
                                            id="tooltip-tags"
                                        />
                                    </label>
                                    <TagMultiSelect
                                        value={tags}
                                        onChange={(next) => setTags(next)}
                                        disabled={submitting}
                                    />
                                </div>

                                <div className="field">
                                    <label>
                                        Availability
                                        <HelpTooltip
                                            text="Who can view this dataset: Public, Private (creator only), Organization, Admins, or Owners. Restricted levels apply only when your organization is private."
                                            id="tooltip-private"
                                        />
                                    </label>
                                    <select
                                        value={String(availability)}
                                        onChange={(e) =>
                                            setAvailability(
                                                Number(e.target.value)
                                            )
                                        }
                                        disabled={!orgPrivate}
                                        aria-disabled={!orgPrivate}
                                    >
                                        {AVAILABILITY_OPTIONS.map((opt) => (
                                            <option
                                                key={opt.value}
                                                value={String(opt.value)}
                                            >
                                                {opt.label}
                                            </option>
                                        ))}
                                    </select>
                                    {!orgPrivate && (
                                        <span className="hint">
                                            Locked to Public because your
                                            organization does not have private
                                            data enabled.
                                        </span>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Step 2 — Attribution & coverage merged with Files */}
                    {step === 2 && (
                        <div className="form-section">
                            <div className="fs-head">
                                <div>
                                    <h3>Files &amp; attribution</h3>
                                    <p>
                                        Add a file and record its attribution
                                        and coverage. Every file keeps its own
                                        attribution.
                                    </p>
                                </div>
                            </div>

                            {showErrors &&
                                (error ||
                                    files.length === 0 ||
                                    fileErrs.length > 0) && (
                                    <div className="form-note err">
                                        {files.length === 0 && (
                                            <span>
                                                Add at least one file to this
                                                dataset folder.
                                            </span>
                                        )}
                                        {fileErrs.map((f) => (
                                            <span key={f.key}>
                                                <b>{f.name}</b>:{" "}
                                                {f.missing.join(", ")} required.
                                            </span>
                                        ))}
                                        {error && <span>{error}</span>}
                                    </div>
                                )}

                            <FileAccordionList
                                files={files}
                                openKeys={openKeys}
                                onToggle={toggleOpen}
                                onRemove={removeFileEntry}
                                onText={updateFileText}
                                onField={updateFileEntry}
                                disabled={submitting}
                            />

                            <div
                                    className={
                                        "file-drop" +
                                        (dragging ? " drag" : "") +
                                        (files.length ? " compact" : "")
                                    }
                                    onDragOver={(e) => {
                                        e.preventDefault();
                                        setDragging(true);
                                    }}
                                    onDragLeave={(e) => {
                                        e.preventDefault();
                                        setDragging(false);
                                    }}
                                    onDrop={handleDrop}
                                >
                                    <span className="fdic">
                                        <Ic name="dl" size={18} sw={2} />
                                    </span>
                                    <div className="fdmain">
                                        <b>
                                            {dragging
                                                ? "Drop files to add them"
                                                : files.length
                                                ? "Add another file"
                                                : "Drag files here, or click to browse"}
                                        </b>
                                        <span>
                                            {files.length
                                                ? "Its attribution starts from blank."
                                                : "Any format. You can add multiple files at once."}
                                        </span>
                                    </div>
                                    <input
                                        type="file"
                                        onChange={handleFileChange}
                                        accept="*/*"
                                        multiple
                                        aria-label="Add files"
                                    />
                                </div>
                        </div>
                    )}

                    {/* Sticky footer actions */}
                    <div className="form-actions">
                        <div style={{ flex: 1, minWidth: 200 }}>
                            {submitting ? (
                                <>
                                    <div className="progress-track">
                                        <div
                                            className="progress-fill"
                                            role="progressbar"
                                            aria-valuenow={progress}
                                            aria-valuemin="0"
                                            aria-valuemax="100"
                                            style={{ width: `${progress}%` }}
                                        />
                                    </div>
                                    <span
                                        className="mono-token"
                                        style={{
                                            marginTop: 6,
                                            display: "inline-block",
                                        }}
                                    >
                                        Uploading…{" "}
                                        {describeProgress(progress, uploadStats)}
                                    </span>
                                </>
                            ) : (
                                <span className="fa-note">
                                    Step {step} of 2 ·{" "}
                                    {step === 1
                                        ? "Folder basics"
                                        : "Attribution & files"}
                                </span>
                            )}
                        </div>
                        <div style={{ display: "flex", gap: 10 }}>
                            {step === 1 ? (
                                <>
                                    <button
                                        type="button"
                                        className="btn btn-ghost"
                                        onClick={() => navigate("/dashboard")}
                                        disabled={submitting}
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        type="button"
                                        className="btn btn-primary"
                                        onClick={goToStep2}
                                    >
                                        Next: Attribution &amp; files
                                    </button>
                                </>
                            ) : (
                                <>
                                    <button
                                        type="button"
                                        className="btn btn-ghost"
                                        onClick={() => goToStep(1)}
                                        disabled={submitting}
                                    >
                                        Back
                                    </button>
                                    <button
                                        type="submit"
                                        className="btn btn-primary"
                                        disabled={submitting}
                                    >
                                        {submitting
                                            ? "Publishing…"
                                            : "Publish dataset"}
                                    </button>
                                </>
                            )}
                        </div>
                    </div>
                </form>
            </div>
        </div>
    );
}

export default CreateDataset;
