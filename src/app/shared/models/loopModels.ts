import { LoopStateEnum, LoopTypeEnum } from '../services/consts-enums-functions';

export interface LoopTerms {
  min_swap_amount?: string;
  max_swap_amount?: string;
}

export interface LoopQuote {
  amount?: number;
  swap_fee_sat?: string;
  htlc_sweep_fee_sat?: string;
  htlc_publish_fee_sat?: string;
  prepay_amt_sat?: string;
  cltv_delta?: number;
  swap_payment_dest?: string;
  off_chain_swap_routing_fee_percentage?: number;
}

export interface LoopStatus {
  htlc_address?: string;
  id_bytes?: string;
  id?: string;
  error?: any;
}

export interface LoopSwapStatus {
  type?: LoopTypeEnum;
  cost_server?: string;
  cost_offchain?: string;
  htlc_address?: string;
  state?: LoopStateEnum;
  amt?: string;
  cost_onchain?: string;
  initiation_time?: number;
  id_bytes?: string;
  last_update_time?: number;
  id?: string;
  label?: string;
  // Set by the swaps table from `label`: Manual, Easy Autoloop or Autoloop.
  started_by?: string;
}

// The part of loopd's liquidity parameters that the Autoloop tab reads. Amounts and periods
// come as strings, as loopd's REST gateway sends 64-bit numbers.
export interface LoopAutoloop {
  easy_autoloop?: boolean;
  easy_autoloop_local_target_sat?: string;
  autoloop_budget_sat?: string;
  autoloop_budget_refresh_period_sec?: string;
  fee_ppm?: string;
  fee_categories_set?: boolean;
  autoloop?: boolean;
  rules_count?: number;
}

export interface LoopAutoloopUpdate {
  easyAutoloop: boolean;
  localTargetSat?: number;
  budgetSat?: number;
  budgetRefreshPeriodSec?: number;
  feePpm?: number;
}

export interface LoopAutoloopState {
  settings: LoopAutoloop | null;
  error: string;
}
