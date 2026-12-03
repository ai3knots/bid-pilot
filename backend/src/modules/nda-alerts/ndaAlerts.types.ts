export interface NewAlert {
  freelancerProjectId: number;
  subject: string;
  body: string;
  now: Date;
}

export interface DueAlert {
  id: number;
  freelancerProjectId: number;
  subject: string;
  body: string;
  /** Including the try about to be made. */
  attempts: number;
}

export interface NdaAlertSettings {
  recipients: readonly string[];
  /** How often the poller asks Freelancer for NDA projects outside the accounts' skills. */
  searchEverySeconds: number;
  /** A project posted longer ago than this is not news any more. */
  maxAgeMinutes: number;
}

export interface DeliveryResult {
  sent: number;
  failed: number;
}
