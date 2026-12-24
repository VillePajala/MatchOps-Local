/**
 * OwnConceptStore - the Pelikirja own concepts' ("Omat") data contract
 * (Issue #1270). Its own interface like TrainingStore; DataStore extends it,
 * so every backend (LocalDataStore, SupabaseDataStore, SyncedDataStore)
 * implements it.
 *
 * A record is a whole document: a save replaces it, a delete removes it. Sync
 * conflict rule = the non-game rule (migration 059 / 089): the newer edit wins
 * and a concept deleted on another device stays deleted.
 */

import type { OwnConcept } from '@/playbook/ownConcepts';

export interface OwnConceptStore {
  /** The coach's own concepts, newest edit first. Invalid stored ones are skipped. */
  getOwnConcepts(): Promise<OwnConcept[]>;

  /**
   * Insert or replace a concept by id. Stamps updatedAt (and createdAt when new).
   * @throws ValidationError when the concept is invalid (validateConcept), its title is empty or over 36
   */
  saveOwnConcept(record: OwnConcept): Promise<OwnConcept>;

  /** @returns true when deleted, false when it did not exist */
  deleteOwnConcept(id: string): Promise<boolean>;

  /**
   * The titles of own concepts deleted ON THIS DEVICE (id -> title), so a played
   * match's theme can still name a deleted concept ("<title> (poistettu)").
   * Device-only: the cloud backend has none ({}). Never throws.
   */
  getDeletedOwnConceptTitles(): Promise<Record<string, string>>;
}
