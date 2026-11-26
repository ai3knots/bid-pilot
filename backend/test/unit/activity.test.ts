import type { Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { IMPORTANT_ACTIONS, describeAction } from "../../src/modules/audit/audit.catalog.js";
import { changeVerb, idInPath, recordChanges } from "../../src/modules/audit/audit.middleware.js";
import type { AuditService } from "../../src/modules/audit/index.js";
import { activityQuery } from "../../src/modules/audit/audit.dto.js";
import { isRealMonth, monthIn, monthRange } from "../../src/shared/domain/timezone.js";

describe("describeAction", () => {
  const d = describeAction;

  it("words each kind of event for people, with its icon and importance", () => {
    expect(d("auth.login")).toEqual({ importance: "other", kind: "login", message: "Logged in using password" });
    expect(d("auth.logout")).toEqual({ importance: "other", kind: "logout", message: "Logged out" });
    expect(d("token.expired")).toEqual({ importance: "important", kind: "expiring", message: "Freelancer token expired" });
    expect(d("token.replaced")).toMatchObject({ importance: "important", kind: "renewal" });
    expect(d("account.connected")).toMatchObject({ importance: "other", kind: "thumbsup" });
    expect(d("template.created")).toEqual({ importance: "other", kind: "template", message: "Template added" });
    expect(d("ai_template.deleted").message).toBe("AI template deleted");
    expect(d("skill_set.updated")).toMatchObject({ kind: "setting", message: "Skill set changed" });
    expect(d("template_category.moved").message).toBe("Template category moved");
  });

  it("tells turning autobid on or off (important) from changing its settings (not)", () => {
    expect(d("autobid.updated", { change: "turned_on" })).toEqual({ importance: "important", kind: "bidding", message: "Auto bidding turned on" });
    expect(d("autobid.updated", { change: "turned_off" })).toMatchObject({ importance: "important", message: "Auto bidding turned off" });
    expect(d("autobid.updated", { change: "settings" })).toMatchObject({ importance: "other", message: "Auto bidding settings changed" });
    expect(d("autobid.updated", {})).toMatchObject({ importance: "other" }); // an entry from before "change" was recorded
  });

  it("gives the reason an automatic stop, and says when a scheduled start has limits", () => {
    expect(d("autobid.stopped", { reason: "time limit reached" }).message).toBe("Auto bidding stopped: time limit reached");
    expect(d("autobid.stopped", {}).message).toBe("Auto bidding stopped");
    expect(d("autobid.scheduled_started", { stopAfterHours: 9, stopAfterBids: 50 }).message).toBe("Scheduled auto bidding turned on. Stops after 9 hours or 50 bids, whichever happens first");
    expect(d("autobid.scheduled_started", { stopAfterHours: 1 }).message).toBe("Scheduled auto bidding turned on. Stops after 1 hour, whichever happens first");
    expect(d("autobid.scheduled_started", {}).message).toBe("Scheduled auto bidding turned on");
  });

  it("describes bulk skill changes and syncs with their numbers", () => {
    expect(d("skills.bulk_updated", { count: 229, enabled: false }).message).toBe("229 skills switched off");
    expect(d("skills.bulk_updated", { count: 1, state: "excluded" }).message).toBe("1 skill excluded");
    expect(d("skills.bulk_updated", { count: 3, enabled: true }).message).toBe("3 skills switched on");
    expect(d("skills.synced", { added: 2, removed: 1 }).message).toBe("Skills synced from Freelancer (2 added, 1 removed)");
    expect(d("skills.synced", { added: 0, removed: 0 }).message).toBe("Skills synced from Freelancer");
    expect(d("filters.updated", { kind: "ai" }).message).toBe("AI filters changed");
    expect(d("filters.updated", { kind: "bid" }).message).toBe("Bid filters changed");
  });

  it("shows an action it does not know as plain words, never as an error", () => {
    expect(d("some.new_thing_done")).toEqual({ importance: "other", kind: "setting", message: "Some new thing done" });
    expect(d("")).toMatchObject({ message: "Something happened" });
    expect(() => d("account.restricted", { reason: 42 as unknown as string })).not.toThrow();
  });

  it("cannot be made to show markup or an enormous message by a recorded detail", () => {
    const long = "x".repeat(5000);
    expect(d("autobid.stopped", { reason: long }).message.length).toBeLessThan(260);
    // The message is plain text; the page escapes it. It is never built from a field other than the ones named here.
    expect(d("autobid.stopped", { reason: "ok", secret: "TOKEN-123" }).message).not.toContain("TOKEN-123");
  });

  it("knows which actions are always important, and leaves the conditional one out of that list", () => {
    expect(IMPORTANT_ACTIONS).toEqual(expect.arrayContaining(["token.expired", "account.restricted", "autobid.stopped", "killswitch.activated", "auth.password_changed"]));
    expect(IMPORTANT_ACTIONS).not.toContain("autobid.updated");
    expect(IMPORTANT_ACTIONS).not.toContain("template.created");
  });
});

describe("changeVerb and idInPath", () => {
  it("names a successful change from its method and path", () => {
    expect(changeVerb("POST", "/")).toBe("created");
    expect(changeVerb("PUT", "/5")).toBe("updated");
    expect(changeVerb("patch", "/5")).toBe("updated");
    expect(changeVerb("DELETE", "/5")).toBe("deleted");
    expect(changeVerb("POST", "/5/move")).toBe("moved");
    expect(changeVerb("POST", "/defaults")).toBe("defaults_created");
    expect(changeVerb("PUT", "/priority")).toBe("priority_changed");
    expect(changeVerb("DELETE", "/priority")).toBe("priority_reset");
  });

  it("names nothing for a read, or for a method it has no verb for", () => {
    expect(changeVerb("GET", "/")).toBeNull();
    expect(changeVerb("GET", "/5")).toBeNull();
    expect(changeVerb("HEAD", "/")).toBeNull();
    expect(changeVerb("POST", "/priority")).toBeNull();
  });

  it("finds the id a path names", () => {
    expect(idInPath("/5")).toBe(5);
    expect(idInPath("/5/move")).toBe(5);
    expect(idInPath("/")).toBeUndefined();
    expect(idInPath("/priority")).toBeUndefined();
    expect(idInPath("/5abc")).toBeUndefined();
  });
});

describe("recordChanges", () => {
  function run(method: string, path: string, status: number, options: Parameters<typeof recordChanges>[2] = {}) {
    const record = vi.fn().mockResolvedValue(undefined);
    const middleware = recordChanges({ record } as unknown as AuditService, "template", options);
    let onFinish: () => void = () => undefined;
    const res = { statusCode: status, locals: { auth: { userId: 7 }, account: { id: 3 } }, on: (_e: string, cb: () => void) => (onFinish = cb) } as unknown as Response;
    const next = vi.fn();
    middleware({ method, path } as Request, res, next);
    expect(next).toHaveBeenCalledOnce();
    onFinish();
    return record;
  }

  it("records a successful change with the person, the account and the id", () => {
    expect(run("PUT", "/12", 200)).toHaveBeenCalledWith({ actorUserId: 7, accountId: 3, action: "template.updated", details: { id: 12 } });
    expect(run("POST", "/", 201)).toHaveBeenCalledWith({ actorUserId: 7, accountId: 3, action: "template.created", details: {} });
  });

  it("records nothing for a failed request, a read, or something marked as not a change", () => {
    expect(run("POST", "/", 400)).not.toHaveBeenCalled();
    expect(run("PUT", "/12", 404)).not.toHaveBeenCalled();
    expect(run("GET", "/", 200)).not.toHaveBeenCalled();
    expect(run("POST", "/preview", 200, { ignore: (req) => req.path === "/preview" })).not.toHaveBeenCalled();
  });
});

describe("months", () => {
  it("knows a real month, its first and last day, and which month it is somewhere", () => {
    expect(isRealMonth("2026-11")).toBe(true);
    for (const bad of ["2026-13", "2026-00", "26-11", "2026-1", "2026-11-01", "", "nov"]) expect(isRealMonth(bad), bad).toBe(false);
    expect(monthRange("2026-11")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(monthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthRange("2026-12")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(monthIn("UTC", new Date("2026-11-30T23:30:00Z"))).toBe("2026-11");
    expect(monthIn("Asia/Karachi", new Date("2026-11-30T23:30:00Z"))).toBe("2026-12"); // already December there
  });

  it("validates the activity query", () => {
    expect(activityQuery.parse({})).toMatchObject({ tz: "UTC", limit: 50 });
    expect(activityQuery.safeParse({ month: "2026-13" }).success).toBe(false);
    expect(activityQuery.safeParse({ importance: "urgent" }).success).toBe(false);
    expect(activityQuery.safeParse({ tz: "Mars/Olympus" }).success).toBe(false);
    expect(activityQuery.safeParse({ limit: 101 }).success).toBe(false);
  });
});

describe("people actions on the activity page", () => {
  it("shows each one in words, as important, and never with a password in it", () => {
    for (const action of ["user.created", "user.role_changed", "user.disabled", "user.enabled", "user.password_reset", "user.2fa_reset", "account.owner_disabled", "account.owner_enabled"]) {
      const d = describeAction(action, { userId: 7, role: "admin", password: "must-not-appear" });
      expect(d.importance, action).toBe("important");
      expect(d.message, action).not.toMatch(/must-not-appear|undefined/);
      expect(IMPORTANT_ACTIONS).toContain(action);
    }
    expect(describeAction("user.created", { role: "admin" }).message).toBe("Administrator created");
    expect(describeAction("user.created", { role: "operator" }).message).toBe("User created");
    expect(describeAction("account.connected", { byAdmin: true }).message).toBe("Freelancer account connected by an administrator");
    expect(describeAction("account.connected", {}).message).toBe("Freelancer account connected");
  });
});
