import { Button } from "@chakra-ui/react";
import { useEffect, useState, type FormEvent } from "react";
import { useAccount } from "@/account/AccountContext";
import { api, ApiError } from "@/api/client";
import type { FeedProject } from "@/api/types";

interface ReportCheck {
  ok: boolean;
  text: string;
}

interface ProjectReport {
  sections: {
    project: ReportCheck[];
    client: ReportCheck[];
    templates: ReportCheck[];
  };
  footer: string;
}

interface LookupResponse {
  found: boolean;
  hint: string | null;
  project: FeedProject | null;
  report: ProjectReport | null;
}

function formatPostedAt(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleString(undefined, { day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" });
}

function CheckList({ title, items }: { title?: string; items: ReportCheck[] }) {
  if (!items.length) return null;
  return (
    <div className="bp-report-section">
      {title && <h3 className="bp-report-section__title">{title}</h3>}
      <ul className="bp-report-list">
        {items.map((c, i) => (
          <li key={i} className={c.ok ? "bp-report-ok" : "bp-report-bad"}>
            <span className="bp-report-mark" aria-hidden>
              {c.ok ? "✓" : "✕"}
            </span>
            <span>{c.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ProjectReportModal({
  open,
  initialLink = "",
  onClose,
}: {
  open: boolean;
  initialLink?: string;
  onClose: () => void;
}) {
  const { accountId } = useAccount();
  const [link, setLink] = useState(initialLink);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LookupResponse | null>(null);

  const runCheck = async (rawLink: string) => {
    if (accountId == null) return;
    const trimmed = rawLink.trim();
    if (trimmed.length < 10) {
      setError("Paste a Freelancer project link.");
      return;
    }
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const { data } = await api<LookupResponse>(`/accounts/${accountId}/projects/lookup?link=${encodeURIComponent(trimmed)}`);
      setResult(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Lookup failed");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setLink(initialLink);
    setError(null);
    setResult(null);
    if (initialLink.trim().length >= 10 && accountId != null) {
      void runCheck(initialLink);
    }
    // Only re-run when the modal opens with a new link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialLink, accountId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const check = async (e?: FormEvent) => {
    e?.preventDefault();
    await runCheck(link);
  };

  const p = result?.project;
  const report = result?.report;

  return (
    <div className="bp-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="bp-modal bp-report-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Project Report"
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" className="bp-modal-close" aria-label="Close" onClick={onClose}>
          ×
        </button>
        <div className="bp-modal-head">
          <h2>Project Report</h2>
        </div>
        <div className="bp-modal-body">
          <form className="bp-report-form" onSubmit={(e) => void check(e)}>
            <div className="bp-settings-field" style={{ flex: 1 }}>
              <label htmlFor="project-report-link">Freelancer project link</label>
              <input
                id="project-report-link"
                type="url"
                required
                placeholder="https://www.freelancer.com/projects/…"
                value={link}
                onChange={(e) => setLink(e.target.value)}
              />
            </div>
            <div className="bp-report-form__action">
              <label className="bp-report-form__spacer">&nbsp;</label>
              <Button type="submit" colorPalette="blue" loading={loading}>
                Check Project
              </Button>
            </div>
          </form>

          {error && <p className="bp-report-error">{error}</p>}

          {result && !result.found && (
            <p className="bp-report-hint">{result.hint ?? "BidPilot has not seen this project."}</p>
          )}

          {result?.found && p && (
            <div className="bp-report-result">
              <div className="bp-report-title-row">
                <h3 className="bp-report-title">{p.title}</h3>
                <div className="bp-report-meta">
                  <span>{formatPostedAt(p.postedAt)}</span>
                  <span>ID: {p.freelancerProjectId}</span>
                </div>
              </div>
              {p.skills?.length > 0 && (
                <p className="bp-report-skills">{p.skills.map((s) => s.name).join(", ")}</p>
              )}
              {result.hint && <p className="bp-report-hint">{result.hint}</p>}
              {report && (
                <>
                  <CheckList items={report.sections.project} />
                  <CheckList title="Client details" items={report.sections.client} />
                  <CheckList title="Template settings" items={report.sections.templates} />
                  <p className="bp-report-footer">
                    <span aria-hidden>ⓘ </span>
                    {report.footer}
                  </p>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
