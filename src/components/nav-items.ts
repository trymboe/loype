import { Activity, CalendarDays, Dumbbell, LineChart, Map as MapIcon, MessageCircle, Ellipsis, Sun } from "lucide-react";

const ALL = {
  "/": { href: "/", label: "Today", icon: Sun },
  "/plan": { href: "/plan", label: "Plan", icon: CalendarDays },
  "/strength": { href: "/strength", label: "Strength", icon: Dumbbell },
  "/progress": { href: "/progress", label: "Progress", icon: LineChart },
  "/activities": { href: "/activities", label: "Activities", icon: Activity },
  "/routes": { href: "/routes", label: "Routes", icon: MapIcon },
  "/coach": { href: "/coach", label: "Coach", icon: MessageCircle },
  "/more": { href: "/more", label: "More", icon: Ellipsis },
} as const;
type Href = keyof typeof ALL;

/** Phones: six tabs (Coach is the floating button). With strength on, Strength takes Routes' tab and Routes moves under More. */
export function bottomItems(strength: boolean) {
  const keys: Href[] = strength ? ["/", "/plan", "/strength", "/progress", "/activities", "/more"] : ["/", "/plan", "/progress", "/activities", "/routes", "/more"];
  return keys.map((k) => ALL[k]);
}

/** Desktop has room for everything, Coach included. */
export function sideItems(strength: boolean, running: boolean) {
  const keys: Href[] = ["/", "/plan", ...(strength ? (["/strength"] as Href[]) : []), "/progress", "/activities", ...(running || !strength ? (["/routes"] as Href[]) : []), "/coach", "/more"];
  return keys.map((k) => ALL[k]);
}

