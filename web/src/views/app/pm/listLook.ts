import { createContext, useContext } from 'react';

/** 'sheet' is the roomy look of My Tasks; every other list keeps 'classic'. */
export type ListLook = 'classic' | 'sheet';
const ListLookContext = createContext<ListLook>('classic');
export const ListLookProvider = ListLookContext.Provider;
export const useSheetLook = () => useContext(ListLookContext) === 'sheet';
