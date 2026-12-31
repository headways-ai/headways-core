import { CodeBlock } from '../code-block';
import { ComponentPreview } from '../component-preview';
import { HeadingAnchor } from '../heading-anchor';
import { componentDocs } from './docs';
import type { ComponentDoc } from './types';

/**
 * Data-driven section renderers for component documentation pages.
 *
 * Each component page under content/design/components/ is a thin MDX stamp:
 * frontmatter + h2 headings (which feed the TOC) + these section components.
 * All real content lives in the registry (./docs/<slug>.tsx), so every page
 * stays consistent and is cheap to maintain.
 */

function getDoc(name: string): ComponentDoc {
  const doc = componentDocs[name];
  if (!doc) {
    // Fail loudly at build time: a stamped MDX page referencing a missing
    // registry entry should break `next build`, not render a blank section.
    throw new Error(`No component doc registered for "${name}"`);
  }
  return doc;
}

/** Lead paragraph under the page title. */
export function ComponentIntro({ name }: { name: string }) {
  const doc = getDoc(name);
  return <p>{doc.lead}</p>;
}

/** Import statement with copy button. */
export function ComponentImport({ name }: { name: string }) {
  const doc = getDoc(name);
  return <CodeBlock code={doc.importStatement} />;
}

/** All live examples: h3 heading, optional when-to-use line, preview + code. */
export function ComponentExamples({ name }: { name: string }) {
  const doc = getDoc(name);
  return (
    <>
      {doc.examples.map((example) => (
        <section key={example.id}>
          <HeadingAnchor as="h3" id={example.id}>
            {example.title}
          </HeadingAnchor>
          {example.whenToUse && (
            <p>
              <strong>When to use:</strong> {example.whenToUse}
            </p>
          )}
          <ComponentPreview code={example.code} className={example.previewClassName}>
            {example.render}
          </ComponentPreview>
        </section>
      ))}
    </>
  );
}

/** Pixel size specs table. */
export function ComponentSizes({ name }: { name: string }) {
  const doc = getDoc(name);
  if (!doc.sizes) return null;
  const { columns, rows, note } = doc.sizes;
  return (
    <>
      {note && <p>{note}</p>}
      <div className="not-prose border-border bg-surface-75 dark:bg-background my-4 overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-border bg-surface-75 border-b">
              {columns.map((col) => (
                <th key={col} className="text-foreground px-4 py-2.5 text-left font-semibold">
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="border-border border-b last:border-b-0">
                {row.map((cell, j) => (
                  <td
                    key={j}
                    className={
                      j === 0
                        ? 'text-foreground px-4 py-2.5 font-mono text-[13px]'
                        : 'text-foreground-light px-4 py-2.5'
                    }
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Props tables, one per exported component. */
export function ComponentProps({ name }: { name: string }) {
  const doc = getDoc(name);
  return (
    <>
      {doc.props.map((group) => (
        <section key={group.component}>
          {doc.props.length > 1 && (
            <HeadingAnchor as="h4" id={`props-${group.component.toLowerCase()}`}>
              <code>{group.component}</code>
            </HeadingAnchor>
          )}
          <div className="not-prose border-border bg-surface-75 dark:bg-background my-4 overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-border bg-surface-75 border-b">
                  <th className="text-foreground px-4 py-2.5 text-left font-semibold">Prop</th>
                  <th className="text-foreground px-4 py-2.5 text-left font-semibold">Type</th>
                  <th className="text-foreground px-4 py-2.5 text-left font-semibold">Default</th>
                  <th className="text-foreground px-4 py-2.5 text-left font-semibold">
                    Description
                  </th>
                </tr>
              </thead>
              <tbody>
                {group.props.map((row) => (
                  <tr key={row.prop} className="border-border border-b last:border-b-0">
                    <td className="px-4 py-2.5">
                      <code className="text-foreground font-mono text-[13px]">{row.prop}</code>
                    </td>
                    <td className="px-4 py-2.5">
                      <code className="text-foreground-light font-mono text-[13px]">
                        {row.type}
                      </code>
                    </td>
                    <td className="px-4 py-2.5">
                      {row.default ? (
                        <code className="text-foreground-light font-mono text-[13px]">
                          {row.default}
                        </code>
                      ) : (
                        <span className="text-foreground-muted">-</span>
                      )}
                    </td>
                    <td className="text-foreground-light px-4 py-2.5">{row.description ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </>
  );
}

/** Accessibility notes as a bullet list. */
export function ComponentA11y({ name }: { name: string }) {
  const doc = getDoc(name);
  if (!doc.accessibility?.length) return null;
  return (
    <ul>
      {doc.accessibility.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}
