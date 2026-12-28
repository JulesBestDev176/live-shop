/**
 * TikTok, Instagram and Facebook open links in their own small browser. Wave asks that its
 * payment page is not opened inside one, because it cannot always switch to the Wave app.
 */
export const isInAppBrowser = (userAgent: string): boolean =>
  /musical_ly|BytedanceWebview|TikTok|trill|Instagram|FBAN|FBAV/i.test(userAgent);
