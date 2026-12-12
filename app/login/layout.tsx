import type { ReactNode } from "react";
import { publicMetadata, publicPages, siteUrl } from "../public-pages";

// The public homepage and the direct sign-in URL share the same content.
export const metadata = publicMetadata("/");

const website = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  "@id": siteUrl + "/#website",
  url: siteUrl + "/",
  name: "Njora",
  inLanguage: "de-DE",
  description: publicPages["/"].description,
  publisher: {
    "@type": "Organization",
    name: "Rheinland Solutions",
    url: "https://www.rheinland-solutions.de/",
  },
};

export default function LoginLayout({ children }: { children: ReactNode }) {
  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(website).replace(/</g, "\\u003c") }} />
    {children}
  </>;
}
