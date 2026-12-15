import {
  Shield,
  Radio,
  Search,
  FlaskConical,
  Trophy,
  History,
  Puzzle,
  Briefcase,
  Network,
  ShieldAlert,
  FileText,
  Rss,
  Users,
  Cpu,
  Timer,
  type LucideIcon,
} from "lucide-react";

const ICON_MAP: Record<string, LucideIcon> = {
  Shield,
  Radio,
  Search,
  FlaskConical,
  Trophy,
  History,
  Puzzle,
  Briefcase,
  Network,
  ShieldAlert,
  FileText,
  Rss,
  Users,
  Cpu,
  Timer,
};

interface NavIconProps {
  iconId: string;
  className?: string;
  size?: number;
}

export function NavIcon({ iconId, className, size = 16 }: NavIconProps) {
  const Icon = ICON_MAP[iconId];
  if (!Icon) return null;
  return <Icon className={className} size={size} aria-hidden />;
}
