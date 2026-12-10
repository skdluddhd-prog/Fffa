import type {ComponentType} from 'react';

export type AppModuleId = 'overview' | 'scratchpad' | (string & {});

export interface AppModuleProps {
  onNavigate: (moduleId: AppModuleId) => void;
}

export interface AppModuleDefinition {
  id: AppModuleId;
  label: string;
  section: 'Core' | 'Features';
  description: string;
  icon:
    | 'layout'
    | 'notebook'
    | 'layers'
    | 'shield'
    | 'cpu'
    | 'globe'
    | 'brain'
    | 'radar'
    | 'workflow'
    | 'mic'
    | 'sparkles'
    | 'key';
  component: ComponentType<AppModuleProps>;
}

export interface ScratchpadNote {
  id: string;
  title: string;
  content: string;
  pinned: boolean;
  updatedAt: string;
}
