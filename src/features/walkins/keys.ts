/** Query keys for the doctor queue. The first element of the board key is the prefix the realtime provider invalidates. */
export const walkinKeys = {
  board: (clinicLocationId: string, doctorId: string) => ['walkin-board', clinicLocationId, doctorId] as const,
  consultation: (id: string) => ['consultation', id] as const,
};

/** Query keys for the patient's own entries. The first element is the prefix the realtime provider invalidates. */
export const myWalkinKeys = {
  entry: (id: string) => ['walkin-entry', id] as const,
  mine: ['walkin-mine'] as const,
  preview: (serviceId: string) => ['walkin-join-preview', serviceId] as const,
};
