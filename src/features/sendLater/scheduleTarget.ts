import { create } from 'zustand';

export const useScheduleTarget = create<{ onPick?: (at: Date) => void }>(() => ({}));
