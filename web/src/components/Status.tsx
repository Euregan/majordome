import { Loader } from "lucide-react";
import { statusBadge } from "../labels";
import * as ui from "../ui.css";

export const Status = ({
  item,
}: {
  item: Parameters<typeof statusBadge>[0];
}) => {
  const { status, label, color, previousReview } = statusBadge(item);
  return (
    <span className={ui.row}>
      <span className={ui.badge} style={{ color }}>
        {(status === "RUNNING" || status === "APPLYING") && (
          <Loader size={12} />
        )}
        {label}
      </span>
      {previousReview && (
        <span className={ui.badge} style={{ color: previousReview.color }}>
          {previousReview.label}
        </span>
      )}
    </span>
  );
};
