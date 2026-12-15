import { Loader } from "lucide-react";
import { statusBadge, type DisplayStatus } from "../labels";
import * as ui from "../ui.css";

export const Status = ({
  item,
  implied,
}: {
  item: Parameters<typeof statusBadge>[0];
  /** A status the surrounding list already states, so its badge would only repeat it */
  implied?: DisplayStatus;
}) => {
  const { status, label, color, previousReview } = statusBadge(item);
  if (status === implied && !previousReview) return null;
  return (
    <span className={ui.row}>
      {status !== implied && (
        <span className={ui.badge} style={{ color }}>
          {(status === "RUNNING" || status === "APPLYING") && (
            <Loader size={12} className={ui.spin} />
          )}
          {label}
        </span>
      )}
      {previousReview && (
        <span className={ui.badge} style={{ color: previousReview.color }}>
          {previousReview.label}
        </span>
      )}
    </span>
  );
};
