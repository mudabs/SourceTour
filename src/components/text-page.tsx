export interface TextPageSection {
  heading: string;
  body: string[];
}

/** A plain page of headed paragraphs: the privacy policy, terms and support. */
export function TextPage({
  title,
  updated,
  sections,
}: {
  title: string;
  updated: string;
  sections: TextPageSection[];
}) {
  return (
    <main className="container mx-auto max-w-2xl px-6 py-12">
      <h1 className="text-3xl">{title}</h1>
      <p className="mt-2 text-sm text-[hsl(var(--neo-soft-text))]">
        Last updated {updated}
      </p>
      {sections.map((section) => (
        <section key={section.heading} className="mt-8">
          <h2 className="text-xl">{section.heading}</h2>
          {section.body.map((paragraph) => (
            <p key={paragraph} className="mt-3 leading-relaxed">
              {paragraph}
            </p>
          ))}
        </section>
      ))}
    </main>
  );
}
