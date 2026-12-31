import type { ComponentDoc } from '../types';

import { doc as accordion } from './accordion';
import { doc as alert } from './alert';
import { doc as avatar } from './avatar';
import { doc as badge } from './badge';
import { doc as banner } from './banner';
import { doc as barChart } from './bar-chart';
import { doc as breadcrumbs } from './breadcrumbs';
import { doc as button } from './button';
import { doc as card } from './card';
import { doc as commentComposer } from './comment-composer';
import { doc as commentHighlight } from './comment-highlight';
import { doc as commentMentionPicker } from './comment-mention-picker';
import { doc as commentRail } from './comment-rail';
import { doc as commentThreadCard } from './comment-thread-card';
import { doc as checkbox } from './checkbox';
import { doc as confirmDialog } from './confirm-dialog';
import { doc as dialog } from './dialog';
import { doc as drawer } from './drawer';
import { doc as dropdownMenu } from './dropdown-menu';
import { doc as emptyState } from './empty-state';
import { doc as input } from './input';
import { doc as label } from './label';
import { doc as lineChart } from './line-chart';
import { doc as logsBarChart } from './logs-bar-chart';
import { doc as metricCard } from './metric-card';
import { doc as nakedInput } from './naked-input';
import { doc as nativeSelect } from './native-select';
import { doc as pageActionBar } from './page-action-bar';
import { doc as pageTabs } from './page-tabs';
import { doc as popover } from './popover';
import { doc as progress } from './progress';
import { doc as radioGroup } from './radio-group';
import { doc as scrollArea } from './scroll-area';
import { doc as select } from './select';
import { doc as selectionActions } from './selection-actions';
import { doc as separator } from './separator';
import { doc as skeleton } from './skeleton';
import { doc as toast } from './toast';
import { doc as switchDoc } from './switch';
import { doc as table } from './table';
import { doc as tabs } from './tabs';
import { doc as textarea } from './textarea';
import { doc as toggle } from './toggle';
import { doc as tooltip } from './tooltip';

const docs = [
  accordion,
  alert,
  avatar,
  badge,
  banner,
  barChart,
  breadcrumbs,
  button,
  card,
  checkbox,
  commentComposer,
  commentHighlight,
  commentMentionPicker,
  commentRail,
  commentThreadCard,
  confirmDialog,
  dialog,
  drawer,
  dropdownMenu,
  emptyState,
  input,
  label,
  lineChart,
  logsBarChart,
  metricCard,
  nakedInput,
  nativeSelect,
  pageActionBar,
  pageTabs,
  popover,
  progress,
  radioGroup,
  scrollArea,
  select,
  selectionActions,
  separator,
  skeleton,
  toast,
  switchDoc,
  table,
  tabs,
  textarea,
  toggle,
  tooltip,
];

/** Registry of all component documentation pages, keyed by slug. */
export const componentDocs: Record<string, ComponentDoc> = Object.fromEntries(
  docs.map((doc) => [doc.slug, doc]),
);
