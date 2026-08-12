import AppTabs from '@/components/app-tabs';

/** The tab bar itself. Grouped under `(tabs)` so the root layout can be a Stack: routes
 *  outside this group (the exercise detail screen) then push *over* the tabs, which is the
 *  documented way to reach a screen that is not itself a tab.
 *
 *  Do not add a route file here without a matching NativeTabs.Trigger. A trigger-less route
 *  inside a native tab navigator is silently unreachable -- router.push resolves and simply
 *  does nothing, which is how an earlier version of this app shipped a screen no button
 *  could open. `hidden` on a Trigger is not the answer either: per the SDK 57 docs it means
 *  the tab "cannot be navigated to in any way". */
export default function TabsLayout() {
  return <AppTabs />;
}
