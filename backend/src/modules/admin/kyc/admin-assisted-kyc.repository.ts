import { getMongoDb } from '../../../config/mongo';
import { jsonDb } from '../../../config/json-db';

export class AdminAssistedKycRepository {
  private indexesReady: Promise<void> | null = null;

  private async collection() {
    const db = await getMongoDb();
    if (!this.indexesReady) {
      this.indexesReady = Promise.all([
        db.collection('admin_assisted_kyc').createIndex(
          { userId: 1 },
          { unique: true, name: 'admin_assisted_kyc_user_unique' },
        ),
        db.collection('admin_assisted_kyc').createIndex(
          { aadhaarFingerprint: 1 },
          { unique: true, sparse: true, name: 'admin_assisted_kyc_aadhaar_unique' },
        ),
        db.collection('admin_assisted_kyc').createIndex(
          { panFingerprint: 1 },
          { unique: true, sparse: true, name: 'admin_assisted_kyc_pan_unique' },
        ),
        db.collection('admin_assisted_kyc').createIndex(
          { bankAccountFingerprint: 1 },
          { unique: true, sparse: true, name: 'admin_assisted_kyc_bank_account_unique' },
        ),
      ]).then(() => undefined);
    }
    await this.indexesReady;
    return db.collection('admin_assisted_kyc');
  }

  async findByUserId(userId: string): Promise<any | null> {
    return (await this.collection()).findOne({ userId });
  }

  async findByVerificationId(verificationId: string): Promise<any | null> {
    return (await this.collection()).findOne({ 'aadhaar.verificationId': verificationId });
  }

  async findByPaymentLinkId(linkId: string): Promise<any | null> {
    return (await this.collection()).findOne({ 'payment.linkId': linkId });
  }

  async findByFingerprint(
    field: 'aadhaarFingerprint' | 'panFingerprint' | 'bankAccountFingerprint',
    value: string,
  ) {
    return (await this.collection()).findOne({ [field]: value });
  }

  async save(userId: string, patch: Record<string, unknown>) {
    const collection = await this.collection();
    await collection.updateOne(
      { userId },
      {
        $set: { ...patch, userId, updatedAt: new Date().toISOString() },
        $setOnInsert: { createdAt: new Date().toISOString() },
        $unset: { aadhar_number: '', aadhaar_number: '' },
      },
      { upsert: true },
    );
    return collection.findOne({ userId });
  }

  async audit(entry: {
    userId: string;
    adminId: string;
    step: string;
    outcome: 'success' | 'failure';
    referenceId?: string | null;
    reason?: string | null;
  }) {
    const db = await getMongoDb();
    await db.collection('admin_kyc_audit').insertOne({
      ...entry,
      createdAt: new Date().toISOString(),
    });
  }

  private syncLocal(collectionName: string, document: any, filter: Record<string, unknown>) {
    if (!document) return null;
    const { _id, ...row } = document;
    if (row.id == null && _id != null) row.id = String(_id);
    jsonDb.upsertLocalRow(collectionName, row, filter);
    return row;
  }

  async updateRow(
    collectionName: string,
    filter: Record<string, unknown>,
    patch: Record<string, unknown>,
    upsert = false,
  ) {
    const db = await getMongoDb();
    await db.collection(collectionName).updateOne(
      filter,
      {
        $set: { ...patch, updatedAt: new Date().toISOString() },
        ...(upsert ? { $setOnInsert: { createdAt: new Date().toISOString() } } : {}),
      },
      { upsert },
    );
    const document = await db.collection(collectionName).findOne(filter);
    return this.syncLocal(collectionName, document, filter);
  }

  async insertRow(collectionName: string, row: Record<string, unknown>) {
    const db = await getMongoDb();
    const result = await db.collection(collectionName).insertOne(row);
    return this.syncLocal(
      collectionName,
      { ...row, _id: result.insertedId },
      { id: row.id ?? String(result.insertedId) },
    );
  }

  async updateCustomerKyc(userId: string, patch: Record<string, unknown>) {
    const db = await getMongoDb();
    await db.collection('customer_kyc').updateOne(
      { userId },
      {
        $set: { ...patch, userId, updatedAt: new Date().toISOString() },
        $setOnInsert: { createdAt: new Date().toISOString() },
        $unset: { aadhar_number: '', aadhaar_number: '' },
      },
      { upsert: true },
    );
    const document = await db.collection('customer_kyc').findOne({ userId });
    this.syncLocal('customer_kyc', document, { userId });
  }
}

export const adminAssistedKycRepository = new AdminAssistedKycRepository();
