// What the email about an NDA project says. Pure. The title and description come from strangers, so they are stripped of
// control characters and cut short before they go anywhere near a mail header or body.
import type { FlnProject } from "../../infra/freelancer/projectsApi.js";
import { sanitizeText } from "../../shared/domain/sanitize.js";
import { projectLink } from "../projects/index.js";

export const isNdaProject = (project: Pick<FlnProject, "upgrades">): boolean => project.upgrades["NDA"] === true;

function budgetText(p: FlnProject): string {
  const { min, max } = p.budget;
  const unit = `${p.currency.code}${p.type === "hourly" ? " per hour" : ""}`;
  if (min !== null && max !== null) return `${min} - ${max} ${unit}`;
  if (min !== null) return `from ${min} ${unit}`;
  if (max !== null) return `up to ${max} ${unit}`;
  return "not given";
}

export function composeAlert(project: FlnProject): { subject: string; body: string } {
  const title = sanitizeText(project.title, 120) || `Project ${project.freelancerProjectId}`;
  const skills = project.skills.map((s) => sanitizeText(s.name, 60)).filter(Boolean).join(", ");
  const description = sanitizeText(project.description, 600);
  const body = [
    "A new project that requires an NDA has been posted on Freelancer.",
    "",
    `Title: ${title}`,
    `Type: ${project.type === "hourly" ? "Hourly" : project.type === "fixed" ? "Fixed price" : sanitizeText(project.type, 20)}`,
    `Budget: ${budgetText(project)}`,
    `Skills: ${skills || "not given"}`,
    `Posted: ${project.postedAt.toISOString().slice(0, 16).replace("T", " ")} UTC`,
    `Link: ${projectLink(project.seoUrl) ?? "not given"}`,
    `Project ID: ${project.freelancerProjectId}`,
    ...(description ? ["", description] : []),
    "",
    'To bid from BidPilot: open Search Projects, filter Listing Type "NDA", and press "Sign NDA and bid".',
  ].join("\n");
  return { subject: `New NDA project on Freelancer: ${title}`, body };
}
