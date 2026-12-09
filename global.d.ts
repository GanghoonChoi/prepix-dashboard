interface Window {
  // Google Identity Services (accounts.google.com/gsi/client). Loaded on the
  // auth pages for "Sign in with Google".
  google?: {
    accounts: {
      id: {
        initialize: (config: {
          client_id: string;
          callback: (response: { credential?: string }) => void;
          [key: string]: unknown;
        }) => void;
        renderButton: (
          parent: HTMLElement,
          options: Record<string, unknown>,
        ) => void;
        prompt: () => void;
      };
    };
  };
}
