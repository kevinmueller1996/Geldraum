import type { Metadata } from "next";

export const siteUrl = "https://njora.de";
const socialImage = siteUrl + "/og.png";

// Only public, canonical pages belong here. All other routes inherit noindex.
export const publicPages = {
  "/": {
    title: "Njora – Haushaltsbuch und Finanzplaner ohne Bankanbindung",
    description: "Plane dein Monatsbudget mit Njora. Behalte Fixkosten, flexible Ausgaben und Kreditraten im Blick und sieh, was dir am Monatsende voraussichtlich bleibt.",
  },
  "/support": {
    title: "Njora Hilfe – Anmeldung, Passwort und Datenexport",
    description: "So setzt du dein Njora-Passwort zurück, exportierst deinen Finanzplan und verwaltest dein Konto. Hier findest du auch den direkten Kontakt zum Support.",
  },
  "/kuendigen": {
    title: "Njora Web-Abo online kündigen",
    description: "Kündige dein Njora-Web-Abo zum nächstmöglichen Termin oder zu einem Wunschdatum. Hier erfährst du auch, wie du dein Apple-Abo verwaltest.",
  },
  "/datenschutz": {
    title: "Datenschutz und Cookies bei Njora",
    description: "Erfahre, wie Njora Konto- und Finanzdaten verarbeitet, welche Cookies und lokalen Speicher die App nutzt und wie du deine Daten exportieren oder löschen kannst.",
  },
  "/impressum": {
    title: "Impressum und Kontakt – Njora von Rheinland Solutions",
    description: "Anbieter und Kontakt für Njora. Hier findest du die Anschrift und die E-Mail-Adresse von Kevin Müller, Rheinland Solutions in Solingen.",
  },
  "/nutzungsbedingungen": {
    title: "Njora AGB – Nutzungsbedingungen, Preise und Abos",
    description: "Die Bedingungen für Njora Privat und Business mit Informationen zu Registrierung, Preisen, Probezeit, Abrechnung, Kündigung und Kontolöschung.",
  },
} as const;

export function publicMetadata(path: keyof typeof publicPages): Metadata {
  const { title, description } = publicPages[path];
  const url = siteUrl + path;
  return {
    title,
    description,
    alternates: { canonical: url },
    robots: { index: true, follow: true, "max-image-preview": "large" },
    openGraph: {
      type: "website", locale: "de_DE", siteName: "Njora", title, description, url,
      images: [{ url: socialImage, width: 1200, height: 630, alt: "Njora – persönlicher Finanzüberblick" }],
    },
    twitter: { card: "summary_large_image", title, description, images: [socialImage] },
  };
}
