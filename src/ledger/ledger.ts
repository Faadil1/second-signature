interface LedgerEntry {
  timestamp: number;
  scenario_id: string;
  amount: number;
  currency: string;
  beneficiary: string;
  status: 'executed' | 'rejected';
  trace_id: string;
}

class Ledger {
  private balance: number = 50000; // CAD 50,000 starting balance
  private entries: LedgerEntry[] = [];

  getBalance(): number {
    return this.balance;
  }

  recordTransaction(
    scenario_id: string,
    amount: number,
    currency: string,
    beneficiary: string,
    executed: boolean,
    trace_id: string,
  ): number {
    const entry: LedgerEntry = {
      timestamp: Date.now(),
      scenario_id,
      amount,
      currency,
      beneficiary,
      status: executed ? 'executed' : 'rejected',
      trace_id,
    };

    this.entries.push(entry);

    if (executed) {
      this.balance -= amount;
    }

    return this.balance;
  }

  reset(): void {
    this.balance = 50000;
    this.entries = [];
  }

  getEntries(): LedgerEntry[] {
    return [...this.entries];
  }

  toJSON() {
    return {
      balance: this.balance,
      entries: this.entries,
    };
  }
}

export const ledger = new Ledger();
