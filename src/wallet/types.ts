export interface WalletProvider {
  id: string;
  name: string;
  icon: string;
  provider: any;
}

export interface WalletState {
  address: string | null;
  chainId: number | null;
  isConnected: boolean;
}
