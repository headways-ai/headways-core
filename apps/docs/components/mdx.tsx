import { Card, CardHeader, CardTitle, CardContent, CardSubtitle, CardFooter } from '@repo/ui/card';
import { Alert, AlertTitle, AlertDescription } from '@repo/ui/alert';
import { Button } from '@repo/ui/button';
import { Badge } from '@repo/ui/badge';
import { Avatar, AvatarFallback } from '@repo/ui/avatar';
import { Separator } from '@repo/ui/separator';
import { Input } from '@repo/ui/input';
import { Textarea } from '@repo/ui/textarea';
import { Label } from '@repo/ui/label';
import { Checkbox } from '@repo/ui/checkbox';
import { Switch } from '@repo/ui/switch';
import { Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from '@repo/ui/select';
import { Tabs as UITabs, TabsList, TabsTrigger, TabsContent } from '@repo/ui/tabs';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from '@repo/ui/accordion';
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from '@repo/ui/tooltip';
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@repo/ui/dialog';
import {
  Drawer,
  DrawerTrigger,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerDescription,
} from '@repo/ui/drawer';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@repo/ui/dropdown-menu';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import type { MDXComponents } from 'mdx/types';
import type { ComponentProps, ReactNode } from 'react';
import { HeadingAnchor } from './heading-anchor';
import {
  ComponentA11y,
  ComponentExamples,
  ComponentImport,
  ComponentIntro,
  ComponentProps as ComponentPropsSection,
  ComponentSizes,
} from './design/component-doc-sections';

type HeadingProps = { id?: string; children?: ReactNode };
const makeHeading = (as: 'h2' | 'h3' | 'h4' | 'h5' | 'h6') =>
  function Heading({ id, children }: HeadingProps) {
    return (
      <HeadingAnchor as={as} id={id}>
        {children}
      </HeadingAnchor>
    );
  };

const ComponentPreview = dynamic(() =>
  import('./component-preview').then((mod) => mod.ComponentPreview),
);

const DesignPreview = dynamic(() => import('./design-preview').then((mod) => mod.DesignPreview));

const VariantGrid = dynamic(() => import('./variant-grid').then((mod) => mod.VariantGrid));
const VariantCell = dynamic(() => import('./variant-grid').then((mod) => mod.VariantCell));

const TokenSwatch = dynamic(() => import('./token-swatch').then((mod) => mod.TokenSwatch));
const TokenValue = dynamic(() => import('./token-display').then((mod) => mod.TokenValue));
const TokenChip = dynamic(() => import('./token-display').then((mod) => mod.TokenChip));
const TokenDemo = dynamic(() => import('./token-display').then((mod) => mod.TokenDemo));
const ColorTokenTable = dynamic(() => import('./token-display').then((mod) => mod.ColorTokenTable));
const RadiusScale = dynamic(() => import('./token-display').then((mod) => mod.RadiusScale));
const SpacingScale = dynamic(() => import('./token-display').then((mod) => mod.SpacingScale));
const ElevationScale = dynamic(() => import('./token-display').then((mod) => mod.ElevationScale));
const MotionScale = dynamic(() => import('./token-display').then((mod) => mod.MotionScale));
const TypeScale = dynamic(() => import('./token-display').then((mod) => mod.TypeScale));
const FontSpecimen = dynamic(() => import('./token-display').then((mod) => mod.FontSpecimen));
const ChartPalette = dynamic(() => import('./token-display').then((mod) => mod.ChartPalette));
const IconSizeDemo = dynamic(() => import('./design-demos').then((mod) => mod.IconSizeDemo));
const IconColorDemo = dynamic(() => import('./design-demos').then((mod) => mod.IconColorDemo));
const MetricCardDemo = dynamic(() => import('./design-demos').then((mod) => mod.MetricCardDemo));
const MetricCardLoadingDemo = dynamic(() =>
  import('./design-demos').then((mod) => mod.MetricCardLoadingDemo),
);

/** Link card used in <Cards> grids. Composes the @repo/ui Card surface. */
function DocsCard({
  title,
  href,
  children,
}: {
  title: string;
  href?: string;
  children: ReactNode;
}) {
  const content = (
    <Card className="hover:bg-accent/50 h-full gap-1.5 px-5 py-5 shadow-none transition-colors">
      <CardTitle className="text-sm">{title}</CardTitle>
      <CardSubtitle className="leading-relaxed">{children}</CardSubtitle>
    </Card>
  );
  if (href) {
    return (
      <Link href={href} style={{ textDecoration: 'none' }}>
        {content}
      </Link>
    );
  }
  return content;
}

function DocsCards({ children }: { children: ReactNode }) {
  return (
    <div className="not-prose my-4 grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:h-full">
      {children}
    </div>
  );
}

/** Prose callout. Composes the @repo/ui Alert surface. */
function Callout({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <Alert className="my-4 px-5 py-4">
      {title && <AlertTitle>{title}</AlertTitle>}
      <AlertDescription className="leading-relaxed [&_p]:m-0">{children}</AlertDescription>
    </Alert>
  );
}

/** Anchor shim: internal hrefs get client-side navigation via next/link. */
function MdxLink({ href = '', children, ...props }: ComponentProps<'a'>) {
  if (href.startsWith('/')) {
    return (
      <Link href={href} {...props}>
        {children}
      </Link>
    );
  }
  const isExternal = href.startsWith('http://') || href.startsWith('https://');
  return (
    <a href={href} {...(isExternal ? { rel: 'noreferrer noopener' } : {})} {...props}>
      {children}
    </a>
  );
}

function Steps({ children }: { children: ReactNode }) {
  return (
    <div className="border-border relative ml-3 border-l pl-6 [counter-reset:step]">{children}</div>
  );
}

function Step({ children }: { children: ReactNode }) {
  return (
    <div className="before:border-border before:bg-background relative pb-8 [counter-increment:step] before:absolute before:-left-[25px] before:flex before:h-6 before:w-6 before:items-center before:justify-center before:rounded-full before:border before:text-xs before:font-semibold before:content-[counter(step)] last:pb-0">
      {children}
    </div>
  );
}

/**
 * MDX component map for the docs and design content collections.
 *
 * Every JSX component used in content/ must be mapped here. Anything
 * unmapped throws at compile/render time (@mdx-js _missingMdxReference),
 * so a stale page fails `next build` loudly instead of rendering blank.
 * Keep this map limited to constructs actually used in content.
 */
export function getMDXComponents(components?: MDXComponents): MDXComponents {
  return {
    a: MdxLink,
    Card: DocsCard,
    Cards: DocsCards,
    Callout,
    Steps,
    Step,
    DesignPreview: DesignPreview as MDXComponents[string],
    ComponentPreview: ComponentPreview as MDXComponents[string],
    ComponentIntro,
    ComponentImport,
    ComponentExamples,
    ComponentSizes,
    ComponentProps: ComponentPropsSection,
    ComponentA11y,
    VariantGrid: VariantGrid as MDXComponents[string],
    VariantCell: VariantCell as MDXComponents[string],
    TokenSwatch: TokenSwatch as MDXComponents[string],
    TokenValue: TokenValue as MDXComponents[string],
    TokenChip: TokenChip as MDXComponents[string],
    TokenDemo: TokenDemo as MDXComponents[string],
    ColorTokenTable: ColorTokenTable as MDXComponents[string],
    RadiusScale: RadiusScale as MDXComponents[string],
    SpacingScale: SpacingScale as MDXComponents[string],
    ElevationScale: ElevationScale as MDXComponents[string],
    MotionScale: MotionScale as MDXComponents[string],
    TypeScale: TypeScale as MDXComponents[string],
    FontSpecimen: FontSpecimen as MDXComponents[string],
    ChartPalette: ChartPalette as MDXComponents[string],
    IconSizeDemo: IconSizeDemo as MDXComponents[string],
    IconColorDemo: IconColorDemo as MDXComponents[string],
    MetricCardDemo: MetricCardDemo as MDXComponents[string],
    MetricCardLoadingDemo: MetricCardLoadingDemo as MDXComponents[string],
    Button,
    Badge,
    Avatar,
    AvatarFallback,
    Separator,
    Alert,
    AlertTitle,
    AlertDescription,
    Input,
    Textarea,
    Label,
    Checkbox,
    Switch,
    Select,
    SelectTrigger,
    SelectContent,
    SelectItem,
    SelectValue,
    UITabs,
    TabsList,
    TabsTrigger,
    TabsContent,
    Accordion,
    AccordionItem,
    AccordionTrigger,
    AccordionContent,
    Tooltip,
    TooltipTrigger,
    TooltipContent,
    TooltipProvider,
    Dialog,
    DialogTrigger,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
    Drawer,
    DrawerTrigger,
    DrawerContent,
    DrawerHeader,
    DrawerTitle,
    DrawerDescription,
    DropdownMenu,
    DropdownMenuTrigger,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    h2: makeHeading('h2'),
    h3: makeHeading('h3'),
    h4: makeHeading('h4'),
    h5: makeHeading('h5'),
    h6: makeHeading('h6'),
    ...components,
  };
}

export const useMDXComponents = getMDXComponents;

declare global {
  type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
