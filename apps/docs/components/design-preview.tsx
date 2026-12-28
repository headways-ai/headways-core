'use client';

function ColorSwatch({ name, hex, role }: { name: string; hex: string; role: string }) {
  return (
    <div className="border-border flex items-center gap-3 rounded-lg border p-3">
      <div
        className="border-border h-12 w-12 shrink-0 rounded-md border"
        style={{ backgroundColor: hex }}
      />
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-foreground text-sm font-semibold">{name}</span>
          <code className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-xs">
            {hex}
          </code>
        </div>
        <p className="text-muted-foreground text-xs">{role}</p>
      </div>
    </div>
  );
}

function TypeSpecimen({
  label,
  family,
  size,
  weight,
  tracking,
  sample,
}: {
  label: string;
  family: string;
  size: string;
  weight: number;
  tracking?: string;
  sample: string;
}) {
  return (
    <div className="border-border border-b py-4 last:border-0">
      <div className="mb-1 flex items-baseline gap-3">
        <code className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-xs">
          {label}
        </code>
        <span className="text-muted-foreground text-xs">
          {family} / {size} / {weight}
          {tracking ? ` / ${tracking}` : ''}
        </span>
      </div>
      <p
        style={{
          fontFamily: family,
          fontSize: size,
          fontWeight: weight,
          letterSpacing: tracking || 'normal',
          lineHeight: 1.3,
          color: '#1A2615',
        }}
      >
        {sample}
      </p>
    </div>
  );
}

function ButtonPreview({
  label,
  bg,
  color,
  border,
}: {
  label: string;
  bg: string;
  color: string;
  border?: string;
}) {
  return (
    <button
      type="button"
      style={{
        backgroundColor: bg,
        color,
        border: border || 'none',
        borderRadius: '16px',
        padding: '12px 24px',
        fontFamily: 'Denim, General Sans, sans-serif',
        fontSize: '12px',
        fontWeight: 'var(--font-weight-semibold)',
        letterSpacing: '0.08em',
        textTransform: 'uppercase' as const,
        cursor: 'pointer',
      }}
    >
      {label}
    </button>
  );
}

function ShadowPreview({ token, value }: { token: string; value: string }) {
  return (
    <div className="flex items-center gap-4">
      <div className="h-16 w-24 rounded-xl bg-white" style={{ boxShadow: value }} />
      <div>
        <code className="text-foreground text-xs font-semibold">{token}</code>
        <p className="text-muted-foreground text-xs">{value}</p>
      </div>
    </div>
  );
}

function SpacingBar({ token, value }: { token: string; value: string }) {
  return (
    <div className="flex items-center gap-3">
      <code className="text-muted-foreground w-10 shrink-0 text-right text-xs">{token}</code>
      <div
        className="h-5 rounded-sm"
        style={{
          width: value,
          backgroundColor: '#B4FB6D',
          minWidth: '4px',
        }}
      />
      <span className="text-muted-foreground text-xs">{value}</span>
    </div>
  );
}

function RadiusPreview({ token, value }: { token: string; value: string }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <div
        className="border-foreground/20 bg-muted h-16 w-16 border-2"
        style={{ borderRadius: value }}
      />
      <div className="text-center">
        <code className="text-xs font-semibold">{token}</code>
        <p className="text-muted-foreground text-xs">{value}</p>
      </div>
    </div>
  );
}

export function DesignPreview() {
  return (
    <div className="space-y-12">
      {/* Colors */}
      <section>
        <h2 className="text-foreground mb-1 text-xl font-semibold">Color Palette</h2>
        <p className="text-muted-foreground mb-4 text-sm">
          Warm, organic tones with a single electric accent.
        </p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <ColorSwatch name="Ink" hex="#1A2615" role="Primary text, headings, CTA bg" />
          <ColorSwatch name="Ink Soft" hex="#2D4A26" role="Secondary text, body copy" />
          <ColorSwatch name="Ink Muted" hex="#5A7A52" role="Captions, metadata" />
          <ColorSwatch name="Cream" hex="#F9F7F5" role="Card surfaces" />
          <ColorSwatch name="Page" hex="#F7F7F7" role="Page background" />
          <ColorSwatch name="Rule" hex="#E5E0D8" role="Borders, dividers" />
          <ColorSwatch name="Rule Strong" hex="#C9C0B4" role="Emphasized borders" />
          <ColorSwatch name="Accent" hex="#4A7E38" role="Links, active states" />
          <ColorSwatch name="Accent Tint" hex="#E6F4D7" role="Hover backgrounds" />
          <ColorSwatch name="Signal" hex="#B4FB6D" role="Primary CTA text, badges" />
          <ColorSwatch name="Signal Hover" hex="#9FF73B" role="Signal hover state" />
        </div>
      </section>

      {/* Typography */}
      <section>
        <h2 className="text-foreground mb-1 text-xl font-semibold">Typography</h2>
        <p className="text-muted-foreground mb-4 text-sm">
          Two-typeface editorial system: Denim for headings, STK Bureau Serif for body.
        </p>
        <div className="border-border rounded-lg border p-4">
          <TypeSpecimen
            label="H1"
            family="Denim, sans-serif"
            size="3rem"
            weight={600}
            tracking="-0.02em"
            sample="AI fluency for every team"
          />
          <TypeSpecimen
            label="H2"
            family="Denim, sans-serif"
            size="2rem"
            weight={600}
            tracking="-0.01em"
            sample="Measure what matters"
          />
          <TypeSpecimen
            label="H3"
            family="Denim, sans-serif"
            size="1.5rem"
            weight={600}
            sample="Organizational maturity levels"
          />
          <TypeSpecimen
            label="Body LG"
            family="STK Bureau Serif, Georgia, serif"
            size="1.125rem"
            weight={400}
            sample="Headways captures how your best people think with AI, then guides everyone else through those exact workflows."
          />
          <TypeSpecimen
            label="Body MD"
            family="STK Bureau Serif, Georgia, serif"
            size="1.0625rem"
            weight={400}
            sample="The diagnostic takes about 10 minutes. You'll get a maturity assessment, fluency snapshot, and tailored pilot proposal."
          />
          <TypeSpecimen
            label="Label"
            family="Denim, sans-serif"
            size="0.75rem"
            weight={600}
            tracking="0.08em"
            sample="START FREE DIAGNOSTIC"
          />
          <TypeSpecimen
            label="Mono"
            family="JetBrains Mono, monospace"
            size="0.875rem"
            weight={400}
            sample="const maturityScore = calculateOrgLevel(responses);"
          />
        </div>
      </section>

      {/* Buttons */}
      <section>
        <h2 className="text-foreground mb-1 text-xl font-semibold">Buttons</h2>
        <p className="text-muted-foreground mb-4 text-sm">
          One primary CTA per screen. Everything else is secondary or ghost.
        </p>
        <div className="border-border flex flex-wrap items-center gap-3 rounded-lg border bg-[#F7F7F7] p-6">
          <ButtonPreview label="Start Diagnostic" bg="#1A2615" color="#B4FB6D" />
          <ButtonPreview label="Learn More" bg="#B4FB6D" color="#1A2615" />
          <ButtonPreview
            label="Secondary"
            bg="transparent"
            color="#1A2615"
            border="1px solid #E5E0D8"
          />
          <ButtonPreview label="Ghost Action" bg="transparent" color="#4A7E38" />
        </div>
      </section>

      {/* Cards */}
      <section>
        <h2 className="text-foreground mb-1 text-xl font-semibold">Cards</h2>
        <p className="text-muted-foreground mb-4 text-sm">
          Primary container for content sections. Three variants by elevation.
        </p>
        <div className="grid grid-cols-1 gap-4 rounded-lg bg-[#F7F7F7] p-6 sm:grid-cols-3">
          <div
            style={{
              background: '#F9F7F5',
              borderRadius: '16px',
              padding: '24px',
              boxShadow: '0 1px 3px rgba(26,38,21,0.04)',
            }}
          >
            <p
              style={{
                fontFamily: 'Denim, sans-serif',
                fontWeight: 'var(--font-weight-semibold)',
                fontSize: '14px',
                color: '#1A2615',
                marginBottom: '8px',
              }}
            >
              Default
            </p>
            <p style={{ fontFamily: 'Georgia, serif', fontSize: '14px', color: '#2D4A26' }}>
              Cream background with subtle shadow.
            </p>
          </div>
          <div
            style={{
              background: '#FFFFFF',
              border: '1px solid #E5E0D8',
              borderRadius: '16px',
              padding: '24px',
              boxShadow: '0 4px 16px rgba(26,38,21,0.06)',
            }}
          >
            <p
              style={{
                fontFamily: 'Denim, sans-serif',
                fontWeight: 'var(--font-weight-semibold)',
                fontSize: '14px',
                color: '#1A2615',
                marginBottom: '8px',
              }}
            >
              Elevated
            </p>
            <p style={{ fontFamily: 'Georgia, serif', fontSize: '14px', color: '#2D4A26' }}>
              White background, border, medium shadow.
            </p>
          </div>
          <div
            style={{
              background: '#FFFFFF',
              border: '1px solid #E5E0D8',
              borderRadius: '16px',
              padding: '24px',
              boxShadow: '0 1px 3px rgba(26,38,21,0.04)',
              cursor: 'pointer',
            }}
          >
            <p
              style={{
                fontFamily: 'Denim, sans-serif',
                fontWeight: 'var(--font-weight-semibold)',
                fontSize: '14px',
                color: '#1A2615',
                marginBottom: '8px',
              }}
            >
              Interactive
            </p>
            <p style={{ fontFamily: 'Georgia, serif', fontSize: '14px', color: '#2D4A26' }}>
              Shadow increases on hover.
            </p>
          </div>
        </div>
      </section>

      {/* Spacing */}
      <section>
        <h2 className="text-foreground mb-1 text-xl font-semibold">Spacing Scale</h2>
        <p className="text-muted-foreground mb-4 text-sm">
          4px/8px grid system. Generous whitespace; content breathes.
        </p>
        <div className="border-border space-y-2 rounded-lg border p-4">
          <SpacingBar token="xs" value="4px" />
          <SpacingBar token="sm" value="8px" />
          <SpacingBar token="md" value="16px" />
          <SpacingBar token="lg" value="24px" />
          <SpacingBar token="xl" value="32px" />
          <SpacingBar token="2xl" value="48px" />
          <SpacingBar token="3xl" value="64px" />
          <SpacingBar token="4xl" value="96px" />
        </div>
      </section>

      {/* Elevation */}
      <section>
        <h2 className="text-foreground mb-1 text-xl font-semibold">Elevation</h2>
        <p className="text-muted-foreground mb-4 text-sm">
          Warm-toned shadows using green-tinted rgba instead of pure black.
        </p>
        <div className="space-y-4 rounded-lg bg-[#F7F7F7] p-6">
          <ShadowPreview token="shadow-sm" value="0 1px 3px rgba(26,38,21,0.04)" />
          <ShadowPreview token="shadow-md" value="0 4px 16px rgba(26,38,21,0.06)" />
          <ShadowPreview token="shadow-lg" value="0 24px 80px -12px rgba(26,38,21,0.06)" />
        </div>
      </section>

      {/* Radius */}
      <section>
        <h2 className="text-foreground mb-1 text-xl font-semibold">Border Radius</h2>
        <p className="text-muted-foreground mb-4 text-sm">
          Generous, warm scale. Max 16px for UI elements.
        </p>
        <div className="border-border flex flex-wrap gap-6 rounded-lg border p-6">
          <RadiusPreview token="sm" value="6px" />
          <RadiusPreview token="md" value="8px" />
          <RadiusPreview token="lg" value="12px" />
          <RadiusPreview token="xl" value="16px" />
        </div>
      </section>

      {/* Input */}
      <section>
        <h2 className="text-foreground mb-1 text-xl font-semibold">Inputs</h2>
        <p className="text-muted-foreground mb-4 text-sm">
          Clean, minimal form elements. Focus shifts border to ink, no colored ring.
        </p>
        <div className="max-w-sm rounded-lg bg-[#F7F7F7] p-6">
          <label
            style={{
              fontFamily: 'Denim, sans-serif',
              fontSize: '14px',
              fontWeight: 'var(--font-weight-semibold)',
              color: '#1A2615',
              display: 'block',
              marginBottom: '6px',
            }}
          >
            Work Email
          </label>
          <input
            type="text"
            placeholder="jane@company.com"
            readOnly
            style={{
              width: '100%',
              backgroundColor: '#FFFFFF',
              border: '1px solid #E5E0D8',
              borderRadius: '8px',
              padding: '10px 14px',
              fontFamily: 'Georgia, serif',
              fontSize: '17px',
              color: '#1A2615',
              outline: 'none',
            }}
          />
        </div>
      </section>
    </div>
  );
}
