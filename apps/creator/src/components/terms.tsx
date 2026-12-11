export interface TermsDoc {
  version: string;
  title: string;
  sections: Array<{ heading?: string; body: string[] }>;
}

/** The Creator Partner Terms as readable text. */
export function Terms({ terms }: { terms: TermsDoc }) {
  return (
    <div className="grid gap-3 text-sm">
      {terms.sections.map((section, i) => (
        <section key={section.heading ?? i}>
          {section.heading ? <h3 className="mb-1 font-semibold">{section.heading}</h3> : null}
          {section.body.map((p) => (
            <p key={p.slice(0, 40)} className="mb-1.5 text-text-muted">
              {p}
            </p>
          ))}
        </section>
      ))}
    </div>
  );
}
