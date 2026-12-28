import type { GuideStatus } from '@/types';

export const isRunning = (guide?: { status: GuideStatus }) =>
  guide?.status === 'READING' || guide?.status === 'EXPLAINING';
