import type { ReactNode } from "react";
import { publicMetadata } from "../public-pages";

export const metadata = publicMetadata("/kuendigen");

export default function CancellationLayout({ children }: { children: ReactNode }) {
  return children;
}
