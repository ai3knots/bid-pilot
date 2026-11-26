// Read-only probe for the profile calls BidPilot's "Refresh Profiles" depends on. Run it yourself, with your own token:
//   FLN_TOKEN=... node spikes/profiles-probe.mjs <your-freelancer-user-id>
// It prints the SHAPE of each success response (key names, types, counts) and never a value. For a refused call it prints the
// API's own error_code and message (a fixed code and a short sentence), which is what is needed to find the right parameters.
// Send the output back so the parser in src/infra/freelancer/profilesApi.ts can be checked against what Freelancer really sends.
import { api } from "./fln.mjs";

const userId = process.argv[2];
if (!userId || !/^\d+$/.test(userId)) {
  console.error("usage: node spikes/profiles-probe.mjs <freelancer user id>");
  process.exit(1);
}

/** Key names and value types, to a depth of 4. Strings are shown only as their type and length. */
function shape(v, depth = 0) {
  if (v === null) return "null";
  if (Array.isArray(v)) return depth > 3 ? `array(${v.length})` : { array: v.length, first: v.length ? shape(v[0], depth + 1) : null };
  if (typeof v === "object") {
    if (depth > 3) return "object";
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x, depth + 1)]));
  }
  return typeof v === "string" ? `string(${v.length})` : typeof v;
}

const attempts = [
  ["self with the profile blurb and skills", "/api/users/0.1/self/", { profile_description: true, jobs: true }],
  ["profiles, by user_ids[]", "/api/users/0.1/profiles/", { user_ids: [userId] }],
  ["profiles, by users[]", "/api/users/0.1/profiles/", { users: [userId] }],
  ["profiles, by user_id", "/api/users/0.1/profiles/", { user_id: userId }],
  ["profiles, by owner_id", "/api/users/0.1/profiles/", { owner_id: userId }],
  ["profiles, by user_ids[] with limit", "/api/users/0.1/profiles/", { user_ids: [userId], limit: 20 }],
  ["profiles, by user_ids[] with jobs", "/api/users/0.1/profiles/", { user_ids: [userId], jobs: true }],
  ["profiles, no filter", "/api/users/0.1/profiles/", {}],
];

for (const [label, path, params] of attempts) {
  try {
    const r = await api("GET", path, { params });
    console.log(`\n## ${label}\nGET ${path}  ->  HTTP ${r.status}  (${r.ms} ms, remaining in this minute: ${r.remaining})`);
    if (r.status >= 400 && r.body && typeof r.body === "object") {
      const clean = (v) => (typeof v === "string" ? v.replace(/[^ -~]/g, "?").slice(0, 200) : null);
      console.log(`error_code: ${clean(r.body.error_code)}
message:    ${clean(r.body.message)}`);
    } else {
      console.log(JSON.stringify(shape(r.body), null, 2));
    }
  } catch (e) {
    console.log(`\n## ${label}\nfailed: ${e instanceof Error ? e.message : "unknown error"}`);
  }
}

// What decides which profiles BidPilot lists and links: the default flag, the status, and how many skills each has. Profile names
// are shown (short labels such as "Web"); descriptions, taglines and rates are not.
try {
  const r = await api("GET", "/api/users/0.1/profiles/", { params: { user_id: userId } });
  const list = r.body?.result?.profiles;
  if (Array.isArray(list)) {
    console.log("\n## summary of the profiles returned for user_id");
    for (const p of list) {
      const label = typeof p.profile_name === "string" ? p.profile_name.replace(/[^\x20-\x7e]/g, "?").slice(0, 40) : null;
      console.log(`id ${p.id}  name=${JSON.stringify(label)}  is_default=${p.is_default}  status=${JSON.stringify(p.status)}  skills=${Array.isArray(p.skill_ids) ? p.skill_ids.length : "n/a"}`);
    }
  }
} catch (e) {
  console.log(`summary failed: ${e instanceof Error ? e.message : "unknown error"}`);
}
