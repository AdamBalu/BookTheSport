export type EntityInput<T> = Omit<T, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>
