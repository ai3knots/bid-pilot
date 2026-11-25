import { Text } from "@chakra-ui/react";
import { useEffect, useState, type KeyboardEvent } from "react";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { SettingsNotice } from "@/components/settings/SettingsNotice";
import { useFilters } from "@/hooks/useFilters";

const matterOpts = [
  { value: "no", label: "Does not matter" },
  { value: "yes", label: "Yes, verified only" },
] as const;

const depositOpts = [
  { value: "no", label: "Does not matter" },
  { value: "yes", label: "Yes, deposit made" },
] as const;

export function ClientFiltersPage() {
  const { accountId, form, patch, loading } = useFilters("bid");
  const [payment, setPayment] = useState("no");
  const [email, setEmail] = useState("no");
  const [deposit, setDeposit] = useState("no");
  const [identity, setIdentity] = useState("no");
  const [rating, setRating] = useState(0);
  const [ratingWindow, setRatingWindow] = useState<"entire_history" | "last12months" | "last3months">("entire_history");
  const [projects, setProjects] = useState(0);
  const [usernames, setUsernames] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!form) return;
    setPayment(form.requirePaymentVerified ? "yes" : "no");
    setEmail(form.requireEmailVerified ? "yes" : "no");
    setDeposit(form.requireDepositMade ? "yes" : "no");
    setIdentity(form.requireIdentityVerified ? "yes" : "no");
    setRating(form.minRating == null || form.minRating <= 0 ? 0 : Math.round(form.minRating));
    setRatingWindow(form.ratingWindow ?? "entire_history");
    setProjects(form.minClientReviews ?? 0);
    setUsernames([...(form.blockedClientUsernames ?? [])]);
  }, [form]);

  if (accountId == null) return <Text>Select an account.</Text>;
  if (!form) return <Text>Loading…</Text>;

  const addUsername = () => {
    const parts = draft
      .split(/[,\s]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length >= 2);
    if (!parts.length) return;
    setUsernames((prev) => [...new Set([...prev, ...parts])]);
    setDraft("");
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addUsername();
    }
  };

  const submit = () => {
    setSaving(true);
    void patch({
      requirePaymentVerified: payment === "yes",
      requireEmailVerified: email === "yes",
      requireDepositMade: deposit === "yes",
      requireIdentityVerified: identity === "yes",
      minRating: rating <= 0 ? null : rating,
      ratingWindow,
      allowUnratedClients: rating <= 0,
      minClientReviews: projects,
      blockedClientUsernames: usernames,
    }).finally(() => setSaving(false));
  };

  return (
    <SettingsCard title="Client Filters" onSubmit={submit} submitting={saving || loading}>
      <SettingsNotice>
        You will see projects on the search page regardless of these filters, however those projects will always be
        ignored when auto bidding is enabled.
      </SettingsNotice>

      <div className="bp-settings-form-grid">
        <div className="bp-settings-field">
          <label htmlFor="payment_verified">Payment verified</label>
          <select id="payment_verified" aria-label="Payment verified" value={payment} onChange={(e) => setPayment(e.target.value)}>
            {matterOpts.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div className="bp-settings-field">
          <label htmlFor="email_verified">Email verified</label>
          <select id="email_verified" aria-label="Email verified" value={email} onChange={(e) => setEmail(e.target.value)}>
            {matterOpts.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div className="bp-settings-field">
          <label htmlFor="deposit_made">Deposit made</label>
          <select id="deposit_made" aria-label="Deposit made" value={deposit} onChange={(e) => setDeposit(e.target.value)}>
            {depositOpts.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div className="bp-settings-field">
          <label htmlFor="identity_verified">Identity verified</label>
          <select id="identity_verified" aria-label="Identity verified" value={identity} onChange={(e) => setIdentity(e.target.value)}>
            {matterOpts.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="bp-settings-form-grid bp-settings-form-grid--2">
        <div className="bp-settings-field">
          <label htmlFor="rating">Minimum rating</label>
          <select id="rating" aria-label="Minimum rating" value={rating} onChange={(e) => setRating(Number(e.target.value))}>
            <option value={0}>Does not matter</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <div className="bp-settings-field">
          <label htmlFor="rating_window">Rating window</label>
          <select
            id="rating_window"
            aria-label="Rating window"
            value={ratingWindow}
            onChange={(e) => setRatingWindow(e.target.value as typeof ratingWindow)}
          >
            <option value="entire_history">Entire history</option>
            <option value="last12months">Last 12 months</option>
            <option value="last3months">Last 3 months</option>
          </select>
        </div>
        <div className="bp-settings-field">
          <label htmlFor="projects">Minimum reviews (when reported)</label>
          <input
            id="projects"
            aria-label="Minimum projects"
            type="number"
            min={0}
            value={projects}
            onChange={(e) => setProjects(Number(e.target.value))}
          />
          <Text fontSize="xs" color="fg.muted" mt={1}>
            Applies when Freelancer includes client review counts; omitted counts pass through.
          </Text>
        </div>
      </div>

      <div className="bp-settings-field">
        <label htmlFor="blacklist">Blacklisted clients (press enter or comma to add username)</label>
        <Text fontSize="xs" color="fg.muted" mb={1}>
          Applies only when Freelancer includes the client&apos;s username on project details (often omitted by the project API).
        </Text>
        <div style={{ border: "1px solid #d1d3e2", borderRadius: "0.25rem", padding: "0.35rem", minHeight: "2.5rem" }}>
          {usernames.map((u) => (
            <span key={u} className="bp-tag-chip">
              {u}
              <button type="button" aria-label={`Remove ${u}`} onClick={() => setUsernames((prev) => prev.filter((x) => x !== u))}>
                ×
              </button>
            </span>
          ))}
          <input
            id="blacklist"
            aria-label="Blacklisted clients"
            placeholder="Enter usernames here"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
            onBlur={addUsername}
            style={{ border: 0, outline: "none", minWidth: "12rem", padding: "0.25rem" }}
          />
        </div>
      </div>
    </SettingsCard>
  );
}
