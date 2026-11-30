import { Loader } from "lucide-react";
import { STATUS_COLORS, STATUS_LABELS, type DisplayStatus } from "../labels";
import * as ui from "../ui.css";

export const Status = ({ status }: { status: DisplayStatus }) => (
  <span className={ui.badge} style={{ color: STATUS_COLORS[status] }}>
    {(status === "RUNNING" || status === "APPLYING") && <Loader size={12} />}
    {STATUS_LABELS[status]}
  </span>
);
