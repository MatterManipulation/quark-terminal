import { IconFrame, Icon as MatterIcon, type IconName as MatterIconName } from "@matter/ui";

const SHARED = {
  plus: "add",
  "split-right": "splitVertical",
  close: "close",
  up: "chevronUp",
  down: "chevronDown",
  right: "chevronRight",
  rerun: "reload",
  agent: "agent",
  warn: "warning",
  search: "search",
  restart: "restart",
  trash: "delete",
} as const satisfies Record<string, MatterIconName>;

const PATHS = {
  keyboard:
    "M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-16a2 2 0 0 1 -2 -2v-10a2 2 0 0 1 2 -2zM6 9h.01M10 9h.01M14 9h.01M18 9h.01M8 13h.01M12 13h.01M16 13h.01M7 16h10",
  case: "M2 16l4.039-9.69a.5.5 0 0 1 .923 0L11 16M22 9v7M3.304 13h6.392M15 12.5a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0 -7 0",
  regex:
    "M17 3v10M12.67 5.5l8.66 5M12.67 10.5l8.66-5M9 17a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v2a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2v-2z",
  terminal:
    "M7 11l2-2-2-2M11 13h4M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2z",
} as const;

export type IconName = keyof typeof SHARED | keyof typeof PATHS;

export function Icon({ name, size = 16 }: { name: IconName; size?: 12 | 14 | 16 | 20 }) {
  const className = `terminal-icon terminal-icon-${size}`;
  return name in SHARED ? (
    <MatterIcon name={SHARED[name as keyof typeof SHARED]} className={className} />
  ) : (
    <IconFrame className={className}>
      <path d={PATHS[name as keyof typeof PATHS]} />
    </IconFrame>
  );
}
