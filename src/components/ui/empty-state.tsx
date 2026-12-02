import type { ReactNode } from "react";

export function EmptyState({
  icon = "↗",
  title,
  description,
  action,
}: {
  icon?: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon" aria-hidden="true">{icon}</div>
      <h3 className="empty-title">{title}</h3>
      <p className="empty-copy">{description}</p>
      {action}
    </div>
  );
}
