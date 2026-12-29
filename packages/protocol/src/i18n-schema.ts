import { z } from 'zod';
import { SUPPORTED_LOCALE_CODES, type Locale } from './i18n.js';

export const LocaleSchema = z.enum(SUPPORTED_LOCALE_CODES as [Locale, ...Locale[]]);
