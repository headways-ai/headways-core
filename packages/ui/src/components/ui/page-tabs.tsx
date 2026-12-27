'use client';

import * as React from 'react';
import { motion } from 'framer-motion';
import type { LucideIcon } from 'lucide-react';

import { cn } from '../../utils';
import { Tabs, TabsList, TabsTrigger } from './tabs';

export interface PageTab {
  id: string;
  label: string;
  icon?: LucideIcon;
}

interface PageTabsProps {
  tabs: PageTab[];
  active: string;
  onChange: (id: string) => void;
  className?: string;
}

export function PageTabs({ tabs, active, onChange, className }: PageTabsProps) {
  // Unique per instance so two PageTabs on one page don't share (and fight over)
  // the same shared-layout indicator.
  const indicatorId = React.useId();
  return (
    <Tabs value={active} onValueChange={onChange} className={cn('gap-0', className)}>
      <TabsList
        variant="line"
        aria-label="Tabs"
        className="border-border w-full justify-start gap-6 border-b px-6 group-data-[orientation=horizontal]/tabs:h-auto"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <TabsTrigger
              key={tab.id}
              value={tab.id}
              className="text-muted-foreground data-[state=active]:text-foreground h-auto flex-none gap-2 py-3 after:hidden"
            >
              {Icon && <Icon className="h-4 w-4" />}
              {tab.label}
              {active === tab.id && (
                <motion.div
                  layoutId={indicatorId}
                  className="bg-brand-default absolute inset-x-0 bottom-0 h-0.5"
                  transition={{ type: 'spring', stiffness: 500, damping: 30 }}
                  style={{ borderRadius: 1 }}
                />
              )}
            </TabsTrigger>
          );
        })}
      </TabsList>
    </Tabs>
  );
}
