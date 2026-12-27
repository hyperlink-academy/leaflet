/**
 * GENERATED CODE - DO NOT MODIFY
 */
import {
  type LexiconDoc,
  Lexicons,
  ValidationError,
  type ValidationResult,
} from '@atproto/lexicon'
import { type $Typed, is$typed, maybe$typed } from './util'

export const schemaDict = {
  AppBskyActorProfile: {
    lexicon: 1,
    id: 'app.bsky.actor.profile',
    defs: {
      main: {
        type: 'record',
        description: 'A declaration of a Bluesky account profile.',
        key: 'literal:self',
        record: {
          type: 'object',
          properties: {
            displayName: {
              type: 'string',
              maxGraphemes: 64,
              maxLength: 640,
            },
            description: {
              type: 'string',
              description: 'Free-form profile description text.',
              maxGraphemes: 256,
              maxLength: 2560,
            },
            avatar: {
              type: 'blob',
              description:
                "Small image to be displayed next to posts from account. AKA, 'profile picture'",
              accept: ['image/png', 'image/jpeg'],
              maxSize: 1000000,
            },
            banner: {
              type: 'blob',
              description:
                'Larger horizontal image to display behind profile view.',
              accept: ['image/png', 'image/jpeg'],
              maxSize: 1000000,
            },
            labels: {
              type: 'union',
              description:
                'Self-label values, specific to the Bluesky application, on the overall account.',
              refs: ['lex:com.atproto.label.defs#selfLabels'],
            },
            joinedViaStarterPack: {
              type: 'ref',
              ref: 'lex:com.atproto.repo.strongRef',
            },
            pinnedPost: {
              type: 'ref',
              ref: 'lex:com.atproto.repo.strongRef',
            },
            createdAt: {
              type: 'string',
              format: 'datetime',
            },
          },
        },
      },
    },
  },
  ComAtprotoLabelDefs: {
    lexicon: 1,
    id: 'com.atproto.label.defs',
    defs: {
      label: {
        type: 'object',
        description:
          'Metadata tag on an atproto resource (eg, repo or record).',
        required: ['src', 'uri', 'val', 'cts'],
        properties: {
          ver: {
            type: 'integer',
            description: 'The AT Protocol version of the label object.',
          },
          src: {
            type: 'string',
            format: 'did',
            description: 'DID of the actor who created this label.',
          },
          uri: {
            type: 'string',
            format: 'uri',
            description:
              'AT URI of the record, repository (account), or other resource that this label applies to.',
          },
          cid: {
            type: 'string',
            format: 'cid',
            description:
              "Optionally, CID specifying the specific version of 'uri' resource this label applies to.",
          },
          val: {
            type: 'string',
            maxLength: 128,
            description:
              'The short string name of the value or type of this label.',
          },
          neg: {
            type: 'boolean',
            description:
              'If true, this is a negation label, overwriting a previous label.',
          },
          cts: {
            type: 'string',
            format: 'datetime',
            description: 'Timestamp when this label was created.',
          },
          exp: {
            type: 'string',
            format: 'datetime',
            description:
              'Timestamp at which this label expires (no longer applies).',
          },
          sig: {
            type: 'bytes',
            description: 'Signature of dag-cbor encoded label.',
          },
        },
      },
      selfLabels: {
        type: 'object',
        description:
          'Metadata tags on an atproto record, published by the author within the record.',
        required: ['values'],
        properties: {
          values: {
            type: 'array',
            items: {
              type: 'ref',
              ref: 'lex:com.atproto.label.defs#selfLabel',
            },
            maxLength: 10,
          },
        },
      },
      selfLabel: {
        type: 'object',
        description:
          'Metadata tag on an atproto record, published by the author within the record. Note that schemas should use #selfLabels, not #selfLabel.',
        required: ['val'],
        properties: {
          val: {
            type: 'string',
            maxLength: 128,
            description:
              'The short string name of the value or type of this label.',
          },
        },
      },
      labelValueDefinition: {
        type: 'object',
        description:
          'Declares a label value and its expected interpretations and behaviors.',
        required: ['identifier', 'severity', 'blurs', 'locales'],
        properties: {
          identifier: {
            type: 'string',
            description:
              "The value of the label being defined. Must only include lowercase ascii and the '-' character ([a-z-]+).",
            maxLength: 100,
            maxGraphemes: 100,
          },
          severity: {
            type: 'string',
            description:
              "How should a client visually convey this label? 'inform' means neutral and informational; 'alert' means negative and warning; 'none' means show nothing.",
            knownValues: ['inform', 'alert', 'none'],
          },
          blurs: {
            type: 'string',
            description:
              "What should this label hide in the UI, if applied? 'content' hides all of the target; 'media' hides the images/video/audio; 'none' hides nothing.",
            knownValues: ['content', 'media', 'none'],
          },
          defaultSetting: {
            type: 'string',
            description: 'The default setting for this label.',
            knownValues: ['ignore', 'warn', 'hide'],
            default: 'warn',
          },
          adultOnly: {
            type: 'boolean',
            description:
              'Does the user need to have adult content enabled in order to configure this label?',
          },
          locales: {
            type: 'array',
            items: {
              type: 'ref',
              ref: 'lex:com.atproto.label.defs#labelValueDefinitionStrings',
            },
          },
        },
      },
      labelValueDefinitionStrings: {
        type: 'object',
        description:
          'Strings which describe the label in the UI, localized into a specific language.',
        required: ['lang', 'name', 'description'],
        properties: {
          lang: {
            type: 'string',
            description:
              'The code of the language these strings are written in.',
            format: 'language',
          },
          name: {
            type: 'string',
            description: 'A short human-readable name for the label.',
            maxGraphemes: 64,
            maxLength: 640,
          },
          description: {
            type: 'string',
            description:
              'A longer description of what the label means and why it might be applied.',
            maxGraphemes: 10000,
            maxLength: 100000,
          },
        },
      },
      labelValue: {
        type: 'string',
        knownValues: [
          '!hide',
          '!no-promote',
          '!warn',
          '!no-unauthenticated',
          'dmca-violation',
          'doxxing',
          'porn',
          'sexual',
          'nudity',
          'nsfl',
          'gore',
        ],
      },
    },
  },
  ComAtprotoRepoApplyWrites: {
    lexicon: 1,
    id: 'com.atproto.repo.applyWrites',
    defs: {
      main: {
        type: 'procedure',
        description:
          'Apply a batch transaction of repository creates, updates, and deletes. Requires auth, implemented by PDS.',
        input: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: ['repo', 'writes'],
            properties: {
              repo: {
                type: 'string',
                format: 'at-identifier',
                description:
                  'The handle or DID of the repo (aka, current account).',
              },
              validate: {
                type: 'boolean',
                description:
                  "Can be set to 'false' to skip Lexicon schema validation of record data across all operations, 'true' to require it, or leave unset to validate only for known Lexicons.",
              },
              writes: {
                type: 'array',
                items: {
                  type: 'union',
                  refs: [
                    'lex:com.atproto.repo.applyWrites#create',
                    'lex:com.atproto.repo.applyWrites#update',
                    'lex:com.atproto.repo.applyWrites#delete',
                  ],
                  closed: true,
                },
              },
              swapCommit: {
                type: 'string',
                description:
                  'If provided, the entire operation will fail if the current repo commit CID does not match this value. Used to prevent conflicting repo mutations.',
                format: 'cid',
              },
            },
          },
        },
        output: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: [],
            properties: {
              commit: {
                type: 'ref',
                ref: 'lex:com.atproto.repo.defs#commitMeta',
              },
              results: {
                type: 'array',
                items: {
                  type: 'union',
                  refs: [
                    'lex:com.atproto.repo.applyWrites#createResult',
                    'lex:com.atproto.repo.applyWrites#updateResult',
                    'lex:com.atproto.repo.applyWrites#deleteResult',
                  ],
                  closed: true,
                },
              },
            },
          },
        },
        errors: [
          {
            name: 'InvalidSwap',
            description:
              "Indicates that the 'swapCommit' parameter did not match current commit.",
          },
        ],
      },
      create: {
        type: 'object',
        description: 'Operation which creates a new record.',
        required: ['collection', 'value'],
        properties: {
          collection: {
            type: 'string',
            format: 'nsid',
          },
          rkey: {
            type: 'string',
            maxLength: 512,
            format: 'record-key',
            description:
              'NOTE: maxLength is redundant with record-key format. Keeping it temporarily to ensure backwards compatibility.',
          },
          value: {
            type: 'unknown',
          },
        },
      },
      update: {
        type: 'object',
        description: 'Operation which updates an existing record.',
        required: ['collection', 'rkey', 'value'],
        properties: {
          collection: {
            type: 'string',
            format: 'nsid',
          },
          rkey: {
            type: 'string',
            format: 'record-key',
          },
          value: {
            type: 'unknown',
          },
        },
      },
      delete: {
        type: 'object',
        description: 'Operation which deletes an existing record.',
        required: ['collection', 'rkey'],
        properties: {
          collection: {
            type: 'string',
            format: 'nsid',
          },
          rkey: {
            type: 'string',
            format: 'record-key',
          },
        },
      },
      createResult: {
        type: 'object',
        required: ['uri', 'cid'],
        properties: {
          uri: {
            type: 'string',
            format: 'at-uri',
          },
          cid: {
            type: 'string',
            format: 'cid',
          },
          validationStatus: {
            type: 'string',
            knownValues: ['valid', 'unknown'],
          },
        },
      },
      updateResult: {
        type: 'object',
        required: ['uri', 'cid'],
        properties: {
          uri: {
            type: 'string',
            format: 'at-uri',
          },
          cid: {
            type: 'string',
            format: 'cid',
          },
          validationStatus: {
            type: 'string',
            knownValues: ['valid', 'unknown'],
          },
        },
      },
      deleteResult: {
        type: 'object',
        required: [],
        properties: {},
      },
    },
  },
  ComAtprotoRepoCreateRecord: {
    lexicon: 1,
    id: 'com.atproto.repo.createRecord',
    defs: {
      main: {
        type: 'procedure',
        description:
          'Create a single new repository record. Requires auth, implemented by PDS.',
        input: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: ['repo', 'collection', 'record'],
            properties: {
              repo: {
                type: 'string',
                format: 'at-identifier',
                description:
                  'The handle or DID of the repo (aka, current account).',
              },
              collection: {
                type: 'string',
                format: 'nsid',
                description: 'The NSID of the record collection.',
              },
              rkey: {
                type: 'string',
                format: 'record-key',
                description: 'The Record Key.',
                maxLength: 512,
              },
              validate: {
                type: 'boolean',
                description:
                  "Can be set to 'false' to skip Lexicon schema validation of record data, 'true' to require it, or leave unset to validate only for known Lexicons.",
              },
              record: {
                type: 'unknown',
                description: 'The record itself. Must contain a $type field.',
              },
              swapCommit: {
                type: 'string',
                format: 'cid',
                description:
                  'Compare and swap with the previous commit by CID.',
              },
            },
          },
        },
        output: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: ['uri', 'cid'],
            properties: {
              uri: {
                type: 'string',
                format: 'at-uri',
              },
              cid: {
                type: 'string',
                format: 'cid',
              },
              commit: {
                type: 'ref',
                ref: 'lex:com.atproto.repo.defs#commitMeta',
              },
              validationStatus: {
                type: 'string',
                knownValues: ['valid', 'unknown'],
              },
            },
          },
        },
        errors: [
          {
            name: 'InvalidSwap',
            description:
              "Indicates that 'swapCommit' didn't match current repo commit.",
          },
        ],
      },
    },
  },
  ComAtprotoRepoDefs: {
    lexicon: 1,
    id: 'com.atproto.repo.defs',
    defs: {
      commitMeta: {
        type: 'object',
        required: ['cid', 'rev'],
        properties: {
          cid: {
            type: 'string',
            format: 'cid',
          },
          rev: {
            type: 'string',
            format: 'tid',
          },
        },
      },
    },
  },
  ComAtprotoRepoDeleteRecord: {
    lexicon: 1,
    id: 'com.atproto.repo.deleteRecord',
    defs: {
      main: {
        type: 'procedure',
        description:
          "Delete a repository record, or ensure it doesn't exist. Requires auth, implemented by PDS.",
        input: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: ['repo', 'collection', 'rkey'],
            properties: {
              repo: {
                type: 'string',
                format: 'at-identifier',
                description:
                  'The handle or DID of the repo (aka, current account).',
              },
              collection: {
                type: 'string',
                format: 'nsid',
                description: 'The NSID of the record collection.',
              },
              rkey: {
                type: 'string',
                format: 'record-key',
                description: 'The Record Key.',
              },
              swapRecord: {
                type: 'string',
                format: 'cid',
                description:
                  'Compare and swap with the previous record by CID.',
              },
              swapCommit: {
                type: 'string',
                format: 'cid',
                description:
                  'Compare and swap with the previous commit by CID.',
              },
            },
          },
        },
        output: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            properties: {
              commit: {
                type: 'ref',
                ref: 'lex:com.atproto.repo.defs#commitMeta',
              },
            },
          },
        },
        errors: [
          {
            name: 'InvalidSwap',
          },
        ],
      },
    },
  },
  ComAtprotoRepoDescribeRepo: {
    lexicon: 1,
    id: 'com.atproto.repo.describeRepo',
    defs: {
      main: {
        type: 'query',
        description:
          'Get information about an account and repository, including the list of collections. Does not require auth.',
        parameters: {
          type: 'params',
          required: ['repo'],
          properties: {
            repo: {
              type: 'string',
              format: 'at-identifier',
              description: 'The handle or DID of the repo.',
            },
          },
        },
        output: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: [
              'handle',
              'did',
              'didDoc',
              'collections',
              'handleIsCorrect',
            ],
            properties: {
              handle: {
                type: 'string',
                format: 'handle',
              },
              did: {
                type: 'string',
                format: 'did',
              },
              didDoc: {
                type: 'unknown',
                description: 'The complete DID document for this account.',
              },
              collections: {
                type: 'array',
                description:
                  'List of all the collections (NSIDs) for which this repo contains at least one record.',
                items: {
                  type: 'string',
                  format: 'nsid',
                },
              },
              handleIsCorrect: {
                type: 'boolean',
                description:
                  'Indicates if handle is currently valid (resolves bi-directionally)',
              },
            },
          },
        },
      },
    },
  },
  ComAtprotoRepoGetRecord: {
    lexicon: 1,
    id: 'com.atproto.repo.getRecord',
    defs: {
      main: {
        type: 'query',
        description:
          'Get a single record from a repository. Does not require auth.',
        parameters: {
          type: 'params',
          required: ['repo', 'collection', 'rkey'],
          properties: {
            repo: {
              type: 'string',
              format: 'at-identifier',
              description: 'The handle or DID of the repo.',
            },
            collection: {
              type: 'string',
              format: 'nsid',
              description: 'The NSID of the record collection.',
            },
            rkey: {
              type: 'string',
              description: 'The Record Key.',
              format: 'record-key',
            },
            cid: {
              type: 'string',
              format: 'cid',
              description:
                'The CID of the version of the record. If not specified, then return the most recent version.',
            },
          },
        },
        output: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: ['uri', 'value'],
            properties: {
              uri: {
                type: 'string',
                format: 'at-uri',
              },
              cid: {
                type: 'string',
                format: 'cid',
              },
              value: {
                type: 'unknown',
              },
            },
          },
        },
        errors: [
          {
            name: 'RecordNotFound',
          },
        ],
      },
    },
  },
  ComAtprotoRepoImportRepo: {
    lexicon: 1,
    id: 'com.atproto.repo.importRepo',
    defs: {
      main: {
        type: 'procedure',
        description:
          'Import a repo in the form of a CAR file. Requires Content-Length HTTP header to be set.',
        input: {
          encoding: 'application/vnd.ipld.car',
        },
      },
    },
  },
  ComAtprotoRepoListMissingBlobs: {
    lexicon: 1,
    id: 'com.atproto.repo.listMissingBlobs',
    defs: {
      main: {
        type: 'query',
        description:
          'Returns a list of missing blobs for the requesting account. Intended to be used in the account migration flow.',
        parameters: {
          type: 'params',
          properties: {
            limit: {
              type: 'integer',
              minimum: 1,
              maximum: 1000,
              default: 500,
            },
            cursor: {
              type: 'string',
            },
          },
        },
        output: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: ['blobs'],
            properties: {
              cursor: {
                type: 'string',
              },
              blobs: {
                type: 'array',
                items: {
                  type: 'ref',
                  ref: 'lex:com.atproto.repo.listMissingBlobs#recordBlob',
                },
              },
            },
          },
        },
      },
      recordBlob: {
        type: 'object',
        required: ['cid', 'recordUri'],
        properties: {
          cid: {
            type: 'string',
            format: 'cid',
          },
          recordUri: {
            type: 'string',
            format: 'at-uri',
          },
        },
      },
    },
  },
  ComAtprotoRepoListRecords: {
    lexicon: 1,
    id: 'com.atproto.repo.listRecords',
    defs: {
      main: {
        type: 'query',
        description:
          'List a range of records in a repository, matching a specific collection. Does not require auth.',
        parameters: {
          type: 'params',
          required: ['repo', 'collection'],
          properties: {
            repo: {
              type: 'string',
              format: 'at-identifier',
              description: 'The handle or DID of the repo.',
            },
            collection: {
              type: 'string',
              format: 'nsid',
              description: 'The NSID of the record type.',
            },
            limit: {
              type: 'integer',
              minimum: 1,
              maximum: 100,
              default: 50,
              description: 'The number of records to return.',
            },
            cursor: {
              type: 'string',
            },
            rkeyStart: {
              type: 'string',
              description:
                'DEPRECATED: The lowest sort-ordered rkey to start from (exclusive)',
            },
            rkeyEnd: {
              type: 'string',
              description:
                'DEPRECATED: The highest sort-ordered rkey to stop at (exclusive)',
            },
            reverse: {
              type: 'boolean',
              description: 'Flag to reverse the order of the returned records.',
            },
          },
        },
        output: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: ['records'],
            properties: {
              cursor: {
                type: 'string',
              },
              records: {
                type: 'array',
                items: {
                  type: 'ref',
                  ref: 'lex:com.atproto.repo.listRecords#record',
                },
              },
            },
          },
        },
      },
      record: {
        type: 'object',
        required: ['uri', 'cid', 'value'],
        properties: {
          uri: {
            type: 'string',
            format: 'at-uri',
          },
          cid: {
            type: 'string',
            format: 'cid',
          },
          value: {
            type: 'unknown',
          },
        },
      },
    },
  },
  ComAtprotoRepoPutRecord: {
    lexicon: 1,
    id: 'com.atproto.repo.putRecord',
    defs: {
      main: {
        type: 'procedure',
        description:
          'Write a repository record, creating or updating it as needed. Requires auth, implemented by PDS.',
        input: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: ['repo', 'collection', 'rkey', 'record'],
            nullable: ['swapRecord'],
            properties: {
              repo: {
                type: 'string',
                format: 'at-identifier',
                description:
                  'The handle or DID of the repo (aka, current account).',
              },
              collection: {
                type: 'string',
                format: 'nsid',
                description: 'The NSID of the record collection.',
              },
              rkey: {
                type: 'string',
                format: 'record-key',
                description: 'The Record Key.',
                maxLength: 512,
              },
              validate: {
                type: 'boolean',
                description:
                  "Can be set to 'false' to skip Lexicon schema validation of record data, 'true' to require it, or leave unset to validate only for known Lexicons.",
              },
              record: {
                type: 'unknown',
                description: 'The record to write.',
              },
              swapRecord: {
                type: 'string',
                format: 'cid',
                description:
                  'Compare and swap with the previous record by CID. WARNING: nullable and optional field; may cause problems with golang implementation',
              },
              swapCommit: {
                type: 'string',
                format: 'cid',
                description:
                  'Compare and swap with the previous commit by CID.',
              },
            },
          },
        },
        output: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: ['uri', 'cid'],
            properties: {
              uri: {
                type: 'string',
                format: 'at-uri',
              },
              cid: {
                type: 'string',
                format: 'cid',
              },
              commit: {
                type: 'ref',
                ref: 'lex:com.atproto.repo.defs#commitMeta',
              },
              validationStatus: {
                type: 'string',
                knownValues: ['valid', 'unknown'],
              },
            },
          },
        },
        errors: [
          {
            name: 'InvalidSwap',
          },
        ],
      },
    },
  },
  ComAtprotoRepoStrongRef: {
    lexicon: 1,
    id: 'com.atproto.repo.strongRef',
    description: 'A URI with a content-hash fingerprint.',
    defs: {
      main: {
        type: 'object',
        required: ['uri', 'cid'],
        properties: {
          uri: {
            type: 'string',
            format: 'at-uri',
          },
          cid: {
            type: 'string',
            format: 'cid',
          },
        },
      },
    },
  },
  ComAtprotoRepoUploadBlob: {
    lexicon: 1,
    id: 'com.atproto.repo.uploadBlob',
    defs: {
      main: {
        type: 'procedure',
        description:
          'Upload a new blob, to be referenced from a repository record. The blob will be deleted if it is not referenced within a time window (eg, minutes). Blob restrictions (mimetype, size, etc) are enforced when the reference is created. Requires auth, implemented by PDS.',
        input: {
          encoding: '*/*',
        },
        output: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: ['blob'],
            properties: {
              blob: {
                type: 'blob',
              },
            },
          },
        },
      },
    },
  },
  PartsPageEmbedCtx: {
    lexicon: 1,
    id: 'parts.page.embed.ctx',
    defs: {
      mode: {
        type: 'string',
        knownValues: ['edit', 'view'],
      },
      bgColor: {
        type: 'string',
      },
      primaryColor: {
        type: 'string',
      },
    },
  },
  PartsPageMentionConfig: {
    lexicon: 1,
    id: 'parts.page.mention.config',
    defs: {
      main: {
        type: 'record',
        key: 'literal:self',
        description:
          "User's configured mention services. Singleton record per user.",
        record: {
          type: 'object',
          required: ['services'],
          properties: {
            services: {
              type: 'array',
              items: {
                type: 'string',
                format: 'at-uri',
              },
              maxLength: 50,
              description:
                'AT URIs of parts.page.mention.service records the user has enabled',
            },
          },
        },
      },
    },
  },
  PartsPageMentionSearch: {
    lexicon: 1,
    id: 'parts.page.mention.search',
    defs: {
      main: {
        type: 'query',
        description:
          'Search a mention service for matching results. A single XRPC host can serve multiple mention services, distinguished by the service AT URI.',
        parameters: {
          type: 'params',
          required: ['service', 'search'],
          properties: {
            service: {
              type: 'string',
              format: 'at-uri',
              description:
                'AT URI of the parts.page.mention.service record identifying which service to query',
            },
            search: {
              type: 'string',
              description: 'Search query string',
            },
            scope: {
              type: 'string',
              description:
                "Optional scope identifier to narrow results within a service, as returned by a previous result's subscope.scope field",
            },
            limit: {
              type: 'integer',
              minimum: 1,
              maximum: 50,
              default: 20,
              description: 'Maximum number of results to return',
            },
          },
        },
        output: {
          encoding: 'application/json',
          schema: {
            type: 'object',
            required: ['results'],
            properties: {
              results: {
                type: 'array',
                items: {
                  type: 'ref',
                  ref: 'lex:parts.page.mention.search#result',
                },
                maxLength: 50,
              },
            },
          },
        },
      },
      result: {
        type: 'object',
        required: ['uri', 'name'],
        properties: {
          uri: {
            type: 'string',
            description: 'Identifier for the mentioned entity',
          },
          name: {
            type: 'string',
            description: 'Display name for the mentioned entity',
          },
          description: {
            type: 'string',
            description: 'A description for the mentioned entity',
          },
          labels: {
            type: 'array',
            items: {
              type: 'ref',
              ref: 'lex:parts.page.mention.search#mentionLabel',
            },
            description:
              'A set of labels to be rendered with the mentionedEntity',
          },
          href: {
            type: 'string',
            format: 'uri',
            description: 'Optional web URL for the mentioned entity',
          },
          icon: {
            type: 'string',
            format: 'uri',
            description:
              'Optional icon URL for the mentioned entity, displayed next to the mention',
          },
          embed: {
            type: 'ref',
            ref: 'lex:parts.page.mention.search#embedInfo',
            description:
              'Optional embed info for creating an embed block instead of an inline mention',
          },
          subscope: {
            type: 'ref',
            ref: 'lex:parts.page.mention.search#subscopeInfo',
            description:
              'Optional subscope info indicating this result can be scoped into for further searching',
          },
        },
      },
      mentionLabel: {
        type: 'object',
        properties: {
          text: {
            type: 'string',
          },
        },
      },
      embedInfo: {
        type: 'object',
        required: ['src'],
        properties: {
          src: {
            type: 'string',
            format: 'uri',
            description: 'Source URL for the iframe embed',
          },
          width: {
            type: 'integer',
            minimum: 16,
            maximum: 3200,
            description: 'Default width of the embed in pixels',
          },
          height: {
            type: 'integer',
            minimum: 16,
            maximum: 3200,
            description: 'Default height of the embed in pixels',
          },
          aspectRatio: {
            type: 'ref',
            ref: 'lex:parts.page.mention.search#aspectRatio',
            description:
              'Aspect ratio of the embed. If provided, takes precedence over width/height for sizing.',
          },
        },
      },
      aspectRatio: {
        type: 'object',
        required: ['width', 'height'],
        properties: {
          width: {
            type: 'integer',
          },
          height: {
            type: 'integer',
          },
        },
      },
      subscopeInfo: {
        type: 'object',
        required: ['scope', 'label'],
        properties: {
          scope: {
            type: 'string',
            description:
              'Scope identifier passed back to the service in subsequent search queries',
          },
          label: {
            type: 'string',
            maxLength: 100,
            description:
              "Display label for the scope-down button (e.g. 'Posts', 'Tracks')",
          },
        },
      },
    },
  },
  PartsPageMentionService: {
    lexicon: 1,
    id: 'parts.page.mention.service',
    defs: {
      main: {
        type: 'record',
        key: 'any',
        description:
          'Declares a mention service. The did is an XRPC service URL that implements parts.page.mention.search.',
        record: {
          type: 'object',
          required: ['name', 'did'],
          properties: {
            name: {
              type: 'string',
              maxLength: 200,
            },
            description: {
              type: 'string',
              maxLength: 2000,
            },
            canBeScopedToDid: {
              type: 'boolean',
            },
            did: {
              type: 'string',
              format: 'did',
              description:
                'DID of the service that implements parts.page.mention.search',
            },
          },
        },
      },
    },
  },
  PubLeafletAudience: {
    lexicon: 1,
    id: 'pub.leaflet.audience',
    defs: {
      public: {
        type: 'object',
        description: 'Anyone, signed in or not.',
        properties: {},
      },
      subscribers: {
        type: 'object',
        description:
          "All free and paid subscribers to the document's publication.",
        properties: {},
      },
      paid: {
        type: 'object',
        description: "All paid members of the document's publication.",
        properties: {},
      },
      tiers: {
        type: 'object',
        description: 'Active members of the selected paid tiers.',
        required: ['tierIds'],
        properties: {
          tierIds: {
            type: 'array',
            items: {
              type: 'string',
              maxLength: 100,
            },
            maxLength: 50,
            description:
              'Paid tier ids that grant access. An empty selection grants no membership access.',
          },
        },
      },
      follows: {
        type: 'object',
        description: "Accounts the document's author follows.",
        properties: {},
      },
      followers: {
        type: 'object',
        description: "Accounts following the document's author.",
        properties: {},
      },
    },
  },
  PubLeafletBlocksBlockquote: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.blockquote',
    defs: {
      main: {
        type: 'object',
        required: ['plaintext'],
        properties: {
          plaintext: {
            type: 'string',
          },
          facets: {
            type: 'array',
            items: {
              type: 'ref',
              ref: 'lex:pub.leaflet.richtext.facet',
            },
          },
        },
      },
    },
  },
  PubLeafletBlocksBskyPost: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.bskyPost',
    defs: {
      main: {
        type: 'object',
        required: ['postRef'],
        properties: {
          postRef: {
            type: 'ref',
            ref: 'lex:com.atproto.repo.strongRef',
          },
          clientHost: {
            type: 'string',
          },
          view: {
            type: 'string',
            knownValues: ['full', 'media'],
          },
        },
      },
    },
  },
  PubLeafletBlocksButton: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.button',
    defs: {
      main: {
        type: 'object',
        required: ['text', 'url'],
        properties: {
          text: {
            type: 'string',
          },
          url: {
            type: 'string',
            format: 'uri',
          },
        },
      },
    },
  },
  PubLeafletBlocksCode: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.code',
    defs: {
      main: {
        type: 'object',
        required: ['plaintext'],
        properties: {
          plaintext: {
            type: 'string',
          },
          language: {
            type: 'string',
          },
          syntaxHighlightingTheme: {
            type: 'string',
          },
        },
      },
    },
  },
  PubLeafletBlocksDrawing: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.drawing',
    defs: {
      main: {
        type: 'object',
        description:
          "Freehand ink strokes. The view box is the area of drawing space the block shows, scaled to the block's width; strokes may reach past it.",
        required: ['viewBox', 'strokes'],
        properties: {
          viewBox: {
            type: 'ref',
            ref: 'lex:pub.leaflet.blocks.drawing#viewBox',
          },
          strokes: {
            type: 'array',
            items: {
              type: 'ref',
              ref: 'lex:pub.leaflet.blocks.drawing#stroke',
            },
          },
          fills: {
            type: 'array',
            items: {
              type: 'ref',
              ref: 'lex:pub.leaflet.blocks.drawing#fill',
            },
            description: 'Painted in order, beneath the strokes.',
          },
        },
      },
      fill: {
        type: 'object',
        description:
          'A filled polygon, painted with the nonzero rule: the region a stroke encloses.',
        required: ['points', 'color'],
        properties: {
          points: {
            type: 'array',
            items: {
              type: 'integer',
            },
            description:
              'Flattened vertices as x, y pairs in drawing space. The last joins back to the first.',
          },
          color: {
            type: 'string',
            description:
              "A CSS hex color, or one of the document theme's colors: primary (text), accent, or tertiary (faded text).",
          },
        },
      },
      viewBox: {
        type: 'object',
        required: ['x', 'y', 'width', 'height'],
        properties: {
          x: {
            type: 'integer',
          },
          y: {
            type: 'integer',
          },
          width: {
            type: 'integer',
            minimum: 1,
          },
          height: {
            type: 'integer',
            minimum: 1,
          },
        },
      },
      stroke: {
        type: 'object',
        description:
          'One pen stroke, drawn in order, rendered as a variable-width outline of its input points (as perfect-freehand does).',
        required: ['points', 'color', 'size'],
        properties: {
          points: {
            type: 'array',
            items: {
              type: 'integer',
            },
            description:
              'Flattened input points as x, y, pressure triples: x and y in drawing space, pressure from 0 to 1000.',
          },
          color: {
            type: 'string',
            description:
              "A CSS hex color, or one of the document theme's colors: primary (text), accent, or tertiary (faded text).",
          },
          size: {
            type: 'integer',
            minimum: 1,
            description: "The stroke's base diameter in drawing space.",
          },
          simulatePressure: {
            type: 'boolean',
            description:
              "The input had no real pressure (a mouse or finger); derive it from the stroke's speed instead.",
          },
        },
      },
    },
  },
  PubLeafletBlocksEmbeddedCanvas: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.embeddedCanvas',
    defs: {
      main: {
        type: 'object',
        required: ['id'],
        description:
          "A fixed-size canvas shown in full inline. id refers to a pub.leaflet.pages.canvas in the document's pages whose width and height bound it.",
        properties: {
          id: {
            type: 'string',
          },
          alt: {
            type: 'string',
            description:
              'Alt text description of the canvas as a picture, for accessibility.',
          },
        },
      },
    },
  },
  PubLeafletBlocksHeader: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.header',
    defs: {
      main: {
        type: 'object',
        required: ['plaintext'],
        properties: {
          level: {
            type: 'integer',
            minimum: 1,
            maximum: 6,
          },
          plaintext: {
            type: 'string',
          },
          facets: {
            type: 'array',
            items: {
              type: 'ref',
              ref: 'lex:pub.leaflet.richtext.facet',
            },
          },
        },
      },
    },
  },
  PubLeafletBlocksHorizontalRule: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.horizontalRule',
    defs: {
      main: {
        type: 'object',
        required: [],
        properties: {},
      },
    },
  },
  PubLeafletBlocksHtml: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.html',
    defs: {
      main: {
        type: 'object',
        required: ['html'],
        properties: {
          html: {
            type: 'string',
            description:
              "Inline HTML rendered via a sandboxed iframe's srcdoc attribute.",
          },
          height: {
            type: 'integer',
            minimum: 16,
            maximum: 1600,
          },
          aspectRatio: {
            type: 'ref',
            ref: 'lex:pub.leaflet.blocks.html#aspectRatio',
          },
        },
      },
      aspectRatio: {
        type: 'object',
        required: ['width', 'height'],
        properties: {
          width: {
            type: 'integer',
          },
          height: {
            type: 'integer',
          },
        },
      },
    },
  },
  PubLeafletBlocksIframe: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.iframe',
    defs: {
      main: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            format: 'uri',
          },
          html: {
            type: 'string',
            description:
              "DEPRECATED — use pub.leaflet.blocks.html instead. Inline HTML rendered via the iframe's srcdoc attribute. Takes precedence over url.",
          },
          height: {
            type: 'integer',
            minimum: 16,
            maximum: 1600,
          },
          aspectRatio: {
            type: 'ref',
            ref: 'lex:pub.leaflet.blocks.iframe#aspectRatio',
          },
        },
      },
      aspectRatio: {
        type: 'object',
        required: ['width', 'height'],
        properties: {
          width: {
            type: 'integer',
          },
          height: {
            type: 'integer',
          },
        },
      },
    },
  },
  PubLeafletBlocksImage: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.image',
    defs: {
      main: {
        type: 'object',
        required: ['image', 'aspectRatio'],
        properties: {
          image: {
            type: 'blob',
            accept: ['image/*'],
            maxSize: 1000000,
          },
          alt: {
            type: 'string',
            description:
              'Alt text description of the image, for accessibility.',
          },
          aspectRatio: {
            type: 'ref',
            ref: 'lex:pub.leaflet.blocks.image#aspectRatio',
          },
          fullBleed: {
            type: 'boolean',
            description:
              'Whether the image should extend to the full width of the container, ignoring padding.',
          },
          width: {
            type: 'integer',
            description:
              'Display width of the image in pixels, capped at the page width.',
          },
        },
      },
      aspectRatio: {
        type: 'object',
        required: ['width', 'height'],
        properties: {
          width: {
            type: 'integer',
          },
          height: {
            type: 'integer',
          },
        },
      },
    },
  },
  PubLeafletBlocksImageGallery: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.imageGallery',
    defs: {
      main: {
        type: 'object',
        required: ['images'],
        properties: {
          images: {
            type: 'array',
            items: {
              type: 'ref',
              ref: 'lex:pub.leaflet.blocks.imageGallery#image',
            },
          },
          format: {
            type: 'string',
            knownValues: ['grid', 'carousel', 'strip', 'masonry'],
          },
          gap: {
            type: 'integer',
            description: 'Gap between images in pixels.',
          },
          maxWidth: {
            type: 'integer',
            description:
              'Max width per image in grid and masonry views (px); drives how many columns fit.',
          },
        },
      },
      image: {
        type: 'object',
        required: ['image', 'aspectRatio'],
        properties: {
          image: {
            type: 'blob',
            accept: ['image/*'],
            maxSize: 1000000,
          },
          alt: {
            type: 'string',
            description:
              'Alt text description of the image, for accessibility.',
          },
          aspectRatio: {
            type: 'ref',
            ref: 'lex:pub.leaflet.blocks.imageGallery#aspectRatio',
          },
        },
      },
      aspectRatio: {
        type: 'object',
        required: ['width', 'height'],
        properties: {
          width: {
            type: 'integer',
          },
          height: {
            type: 'integer',
          },
        },
      },
    },
  },
  PubLeafletBlocksMath: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.math',
    defs: {
      main: {
        type: 'object',
        required: ['tex'],
        properties: {
          tex: {
            type: 'string',
          },
        },
      },
    },
  },
  PubLeafletBlocksMembersOnlyDelimiter: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.membersOnlyDelimiter',
    defs: {
      main: {
        type: 'object',
        description:
          'Marks where members-only content begins and declares which publication members can read past it.',
        required: ['audience'],
        properties: {
          audience: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.audience#subscribers',
              'lex:pub.leaflet.audience#paid',
              'lex:pub.leaflet.audience#tiers',
            ],
            description: 'Who can read past the delimiter.',
          },
          widerReleaseAt: {
            type: 'string',
            format: 'datetime',
            description:
              'When an early-access gate widens to widerReleaseAudience. Absent when the gate never widens.',
          },
          widerReleaseAudience: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.audience#public',
              'lex:pub.leaflet.audience#subscribers',
              'lex:pub.leaflet.audience#paid',
              'lex:pub.leaflet.audience#tiers',
            ],
            description:
              'Who can read past the delimiter once widerReleaseAt passes, in addition to the original audience. public removes the gate entirely.',
          },
        },
      },
    },
  },
  PubLeafletBlocksOrderedList: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.orderedList',
    defs: {
      main: {
        type: 'object',
        required: ['children'],
        properties: {
          startIndex: {
            type: 'integer',
            description:
              'The starting number for this ordered list. Defaults to 1 if not specified.',
          },
          children: {
            type: 'array',
            items: {
              type: 'ref',
              ref: 'lex:pub.leaflet.blocks.orderedList#listItem',
            },
          },
        },
      },
      listItem: {
        type: 'object',
        required: ['content'],
        properties: {
          checked: {
            type: 'boolean',
            description:
              'If present, this item is a checklist item. true = checked, false = unchecked. If absent, this is a normal list item.',
          },
          content: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.blocks.text',
              'lex:pub.leaflet.blocks.header',
              'lex:pub.leaflet.blocks.image',
            ],
          },
          children: {
            type: 'array',
            description:
              'Nested ordered list items. Mutually exclusive with unorderedListChildren; if both are present, children takes precedence.',
            items: {
              type: 'ref',
              ref: 'lex:pub.leaflet.blocks.orderedList#listItem',
            },
          },
          unorderedListChildren: {
            type: 'ref',
            description:
              'A nested unordered list. Mutually exclusive with children; if both are present, children takes precedence.',
            ref: 'lex:pub.leaflet.blocks.unorderedList',
          },
        },
      },
    },
  },
  PubLeafletBlocksPage: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.page',
    defs: {
      main: {
        type: 'object',
        required: ['id'],
        properties: {
          id: {
            type: 'string',
          },
          display: {
            type: 'string',
            knownValues: ['full', 'compact'],
          },
        },
      },
    },
  },
  PubLeafletBlocksPoll: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.poll',
    defs: {
      main: {
        type: 'object',
        required: ['pollRef'],
        properties: {
          pollRef: {
            type: 'ref',
            ref: 'lex:com.atproto.repo.strongRef',
          },
        },
      },
    },
  },
  PubLeafletBlocksPostHeader: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.postHeader',
    defs: {
      main: {
        type: 'object',
        description:
          "The post's header (publication, title, description, byline) placed as a block, so canvas posts can position it. Renders the document's own metadata; carries no content of its own.",
        required: [],
        properties: {
          compact: {
            type: 'boolean',
            description:
              'Show a condensed header: title and byline only, without the description.',
          },
        },
      },
    },
  },
  PubLeafletBlocksPostsList: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.postsList',
    defs: {
      main: {
        type: 'object',
        required: [],
        properties: {
          view: {
            type: 'string',
            knownValues: ['small', 'medium', 'chapter'],
          },
          highlightFirstPost: {
            type: 'boolean',
          },
          showPageCount: {
            type: 'boolean',
            default: true,
            description:
              'In the chapter view, show the number of pages under each chapter.',
          },
          filterByTags: {
            type: 'array',
            items: {
              type: 'string',
            },
          },
          limit: {
            type: 'integer',
            minimum: 1,
            description: 'Show at most this many posts.',
          },
          readerControls: {
            type: 'boolean',
            description:
              'Show reader-facing controls above the list. The readerSearch / readerTagFilter / readerSort flags pick which ones; each defaults to true when this is set.',
          },
          readerSearch: {
            type: 'boolean',
          },
          readerTagFilter: {
            type: 'boolean',
          },
          readerSort: {
            type: 'boolean',
          },
        },
      },
    },
  },
  PubLeafletBlocksQuestions: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.questions',
    defs: {
      main: {
        type: 'object',
        description:
          'Lets readers ask the author public questions (pub.leaflet.interactions.question) and shows the ones the author has answered (pub.leaflet.interactions.answer) or accepted (pub.leaflet.interactions.questionVisibility). Questions are resolved at render time rather than stored on the block.',
        required: [],
        properties: {
          buttonText: {
            type: 'string',
            maxLength: 500,
            maxGraphemes: 50,
            description:
              'Label for the button readers use to submit a question.',
          },
          audience: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.audience#subscribers',
              'lex:pub.leaflet.audience#paid',
              'lex:pub.leaflet.audience#tiers',
              'lex:pub.leaflet.audience#follows',
              'lex:pub.leaflet.audience#followers',
            ],
            description:
              'Who may ask. Absent means anyone. Checked when a question is asked.',
          },
          closesAt: {
            type: 'string',
            format: 'datetime',
            description:
              'When the block stops taking questions. Absent means it never closes. Checked when a question is submitted.',
          },
          showPending: {
            type: 'boolean',
            description:
              "Show readers questions the author hasn't accepted, answered or hidden yet. Defaults to false.",
          },
          key: {
            type: 'string',
            maxLength: 100,
            description:
              "Tells this block apart from the document's other blocks of its type; interaction records name it in their `block` field. Records without a matching key belong to the first block of the type.",
          },
        },
      },
    },
  },
  PubLeafletBlocksRecommendedPubs: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.recommendedPubs',
    defs: {
      main: {
        type: 'object',
        description:
          'The publications this publication recommends, resolved at render time from its recommendations rather than stored on the block.',
        required: [],
        properties: {
          compact: {
            type: 'boolean',
            description:
              'Lay the recommendations out as a single side-scrolling row instead of a grid.',
          },
        },
      },
    },
  },
  PubLeafletBlocksReply: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.reply',
    defs: {
      main: {
        type: 'object',
        description:
          'Lets readers submit their own documents as replies to this one (pub.leaflet.interactions.reply) and shows the ones the author made visible (pub.leaflet.interactions.replyVisibility). Replies are resolved at render time rather than stored on the block.',
        required: [],
        properties: {
          buttonText: {
            type: 'string',
            maxLength: 500,
            maxGraphemes: 50,
            description: 'Label for the button readers use to submit a reply.',
          },
          promptText: {
            type: 'string',
            maxLength: 3000,
            maxGraphemes: 300,
            description:
              'Text inviting readers to reply, shown beside the button.',
          },
          showPublicationTheme: {
            type: 'boolean',
            description:
              "Render each reply in its own publication's theme. Defaults to true.",
          },
          audience: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.audience#subscribers',
              'lex:pub.leaflet.audience#paid',
              'lex:pub.leaflet.audience#tiers',
              'lex:pub.leaflet.audience#follows',
              'lex:pub.leaflet.audience#followers',
            ],
            description:
              'Who may reply. Absent means anyone. Checked when a reply is submitted.',
          },
          closesAt: {
            type: 'string',
            format: 'datetime',
            description:
              'When the block stops taking replies. Absent means it never closes. Checked when a reply is submitted.',
          },
          key: {
            type: 'string',
            maxLength: 100,
            description:
              "Tells this block apart from the document's other blocks of its type; interaction records name it in their `block` field. Records without a matching key belong to the first block of the type.",
          },
        },
      },
    },
  },
  PubLeafletBlocksSignup: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.signup',
    defs: {
      main: {
        type: 'object',
        description:
          "A subscribe/signup form for the publication. Renders the publication's subscribe form; carries no configurable data.",
        required: [],
        properties: {},
      },
    },
  },
  PubLeafletBlocksStandardSitePost: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.standardSitePost',
    defs: {
      main: {
        type: 'object',
        required: ['uri'],
        properties: {
          uri: {
            type: 'string',
            format: 'at-uri',
          },
          cid: {
            type: 'string',
          },
          size: {
            type: 'string',
            knownValues: ['large', 'medium', 'small'],
          },
          showPublicationTheme: {
            type: 'boolean',
          },
        },
      },
    },
  },
  PubLeafletBlocksStandardSitePublication: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.standardSitePublication',
    defs: {
      main: {
        type: 'object',
        required: ['uri'],
        properties: {
          uri: {
            type: 'string',
            format: 'at-uri',
          },
          cid: {
            type: 'string',
          },
          showPublicationTheme: {
            type: 'boolean',
          },
        },
      },
    },
  },
  PubLeafletBlocksTable: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.table',
    defs: {
      main: {
        type: 'object',
        required: ['rows'],
        properties: {
          rows: {
            type: 'array',
            items: {
              type: 'ref',
              ref: 'lex:pub.leaflet.blocks.table#row',
            },
          },
          headerRow: {
            type: 'boolean',
          },
          style: {
            type: 'string',
            knownValues: ['default', 'striped'],
          },
          borders: {
            type: 'boolean',
          },
          columnAlignments: {
            type: 'array',
            items: {
              type: 'string',
              knownValues: ['left', 'center', 'right'],
            },
          },
        },
      },
      row: {
        type: 'object',
        required: ['cells'],
        properties: {
          cells: {
            type: 'array',
            items: {
              type: 'ref',
              ref: 'lex:pub.leaflet.blocks.table#cell',
            },
          },
        },
      },
      cell: {
        type: 'object',
        required: ['plaintext'],
        properties: {
          plaintext: {
            type: 'string',
          },
          facets: {
            type: 'array',
            items: {
              type: 'ref',
              ref: 'lex:pub.leaflet.richtext.facet',
            },
          },
        },
      },
    },
  },
  PubLeafletBlocksText: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.text',
    defs: {
      main: {
        type: 'object',
        required: ['plaintext'],
        properties: {
          plaintext: {
            type: 'string',
          },
          textSize: {
            type: 'string',
            enum: ['default', 'small', 'large'],
          },
          facets: {
            type: 'array',
            items: {
              type: 'ref',
              ref: 'lex:pub.leaflet.richtext.facet',
            },
          },
        },
      },
    },
  },
  PubLeafletBlocksUnorderedList: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.unorderedList',
    defs: {
      main: {
        type: 'object',
        required: ['children'],
        properties: {
          children: {
            type: 'array',
            items: {
              type: 'ref',
              ref: 'lex:pub.leaflet.blocks.unorderedList#listItem',
            },
          },
        },
      },
      listItem: {
        type: 'object',
        required: ['content'],
        properties: {
          checked: {
            type: 'boolean',
            description:
              'If present, this item is a checklist item. true = checked, false = unchecked. If absent, this is a normal list item.',
          },
          content: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.blocks.text',
              'lex:pub.leaflet.blocks.header',
              'lex:pub.leaflet.blocks.image',
            ],
          },
          children: {
            type: 'array',
            description:
              'Nested unordered list items. Mutually exclusive with orderedListChildren; if both are present, children takes precedence.',
            items: {
              type: 'ref',
              ref: 'lex:pub.leaflet.blocks.unorderedList#listItem',
            },
          },
          orderedListChildren: {
            type: 'ref',
            description:
              'Nested ordered list items. Mutually exclusive with children; if both are present, children takes precedence.',
            ref: 'lex:pub.leaflet.blocks.orderedList',
          },
        },
      },
    },
  },
  PubLeafletBlocksWebsite: {
    lexicon: 1,
    id: 'pub.leaflet.blocks.website',
    defs: {
      main: {
        type: 'object',
        required: ['src'],
        properties: {
          previewImage: {
            type: 'blob',
            accept: ['image/*'],
            maxSize: 1000000,
          },
          title: {
            type: 'string',
          },
          description: {
            type: 'string',
          },
          src: {
            type: 'string',
            format: 'uri',
          },
        },
      },
    },
  },
  PubLeafletComment: {
    lexicon: 1,
    id: 'pub.leaflet.comment',
    revision: 1,
    description: 'A lexicon for comments on documents',
    defs: {
      main: {
        type: 'record',
        key: 'tid',
        description: 'Record containing a comment',
        record: {
          type: 'object',
          required: ['subject', 'plaintext', 'createdAt'],
          properties: {
            subject: {
              type: 'string',
              format: 'at-uri',
            },
            createdAt: {
              type: 'string',
              format: 'datetime',
            },
            reply: {
              type: 'ref',
              ref: 'lex:pub.leaflet.comment#replyRef',
            },
            plaintext: {
              type: 'string',
            },
            facets: {
              type: 'array',
              items: {
                type: 'ref',
                ref: 'lex:pub.leaflet.richtext.facet',
              },
            },
            onPage: {
              type: 'string',
            },
            attachment: {
              type: 'union',
              refs: ['lex:pub.leaflet.comment#linearDocumentQuote'],
            },
          },
        },
      },
      linearDocumentQuote: {
        type: 'object',
        required: ['document', 'quote'],
        properties: {
          document: {
            type: 'string',
            format: 'at-uri',
          },
          quote: {
            type: 'ref',
            ref: 'lex:pub.leaflet.pages.linearDocument#quote',
          },
        },
      },
      replyRef: {
        type: 'object',
        required: ['parent'],
        properties: {
          parent: {
            type: 'string',
            format: 'at-uri',
          },
        },
      },
    },
  },
  PubLeafletContent: {
    lexicon: 1,
    id: 'pub.leaflet.content',
    revision: 1,
    description: 'A lexicon for long form rich media documents',
    defs: {
      main: {
        type: 'object',
        description: 'Content format for leaflet documents',
        required: ['pages'],
        properties: {
          pages: {
            type: 'array',
            items: {
              type: 'union',
              refs: [
                'lex:pub.leaflet.pages.linearDocument',
                'lex:pub.leaflet.pages.canvas',
              ],
            },
          },
          blobPages: {
            type: 'blob',
            accept: ['application/json'],
            maxSize: 5000000,
            description:
              'JSON-encoded array of pages. When the inline pages array would be too large to store on the PDS, the pages are uploaded as a blob and referenced here. When set, consumers MUST ignore `pages` and use the decoded blob contents as the page array; the inline `pages` field will be empty or a stub.',
          },
          blobs: {
            type: 'array',
            description:
              'Blobs referenced inside `blobPages`. Load-bearing when `blobPages` is set: the PDS only scans the top level of a record for blob references when deciding what to garbage-collect, so any image/etc. blob now living inside the opaque JSON blob must be mirrored here to remain referenced.',
            items: {
              type: 'blob',
              accept: ['*/*'],
              maxSize: 10000000,
            },
          },
        },
      },
    },
  },
  PubLeafletDocument: {
    lexicon: 1,
    id: 'pub.leaflet.document',
    revision: 1,
    description: 'A lexicon for long form rich media documents',
    defs: {
      main: {
        type: 'record',
        key: 'tid',
        description: 'Record containing a document',
        record: {
          type: 'object',
          required: ['pages', 'author', 'title'],
          properties: {
            title: {
              type: 'string',
              maxLength: 5000,
              maxGraphemes: 500,
            },
            postRef: {
              type: 'ref',
              ref: 'lex:com.atproto.repo.strongRef',
            },
            description: {
              type: 'string',
              maxLength: 30000,
              maxGraphemes: 3000,
            },
            publishedAt: {
              type: 'string',
              format: 'datetime',
            },
            publication: {
              type: 'string',
              format: 'at-uri',
            },
            author: {
              type: 'string',
              format: 'at-identifier',
            },
            theme: {
              type: 'ref',
              ref: 'lex:pub.leaflet.publication#theme',
            },
            preferences: {
              type: 'ref',
              ref: 'lex:pub.leaflet.publication#preferences',
            },
            tags: {
              type: 'array',
              items: {
                type: 'string',
                maxLength: 50,
              },
            },
            coverImage: {
              type: 'blob',
              accept: ['image/png', 'image/jpeg', 'image/webp'],
              maxSize: 1000000,
            },
            pages: {
              type: 'array',
              items: {
                type: 'union',
                refs: [
                  'lex:pub.leaflet.pages.linearDocument',
                  'lex:pub.leaflet.pages.canvas',
                ],
              },
            },
          },
        },
      },
    },
  },
  PubLeafletGraphRecommendations: {
    lexicon: 1,
    id: 'pub.leaflet.graph.recommendations',
    defs: {
      main: {
        type: 'record',
        key: 'any',
        description:
          'Record declaring the publications a publication recommends',
        record: {
          type: 'object',
          required: ['publication', 'recommendations'],
          properties: {
            publication: {
              type: 'string',
              format: 'at-uri',
              description:
                'The publication making the recommendations; must live in the same repo as this record',
            },
            recommendations: {
              type: 'array',
              description: 'Publications this publication recommends',
              items: {
                type: 'string',
                format: 'at-uri',
              },
            },
          },
        },
      },
    },
  },
  PubLeafletGraphSubscription: {
    lexicon: 1,
    id: 'pub.leaflet.graph.subscription',
    defs: {
      main: {
        type: 'record',
        key: 'tid',
        description: 'Record declaring a subscription to a publication',
        record: {
          type: 'object',
          required: ['publication'],
          properties: {
            publication: {
              type: 'string',
              format: 'at-uri',
            },
          },
        },
      },
    },
  },
  PubLeafletInteractionsAnswer: {
    lexicon: 1,
    id: 'pub.leaflet.interactions.answer',
    defs: {
      main: {
        type: 'record',
        key: 'any',
        description:
          "The author's answer to a pub.leaflet.interactions.question, written in the repo that owns the question's subject document. One record per question.",
        record: {
          type: 'object',
          required: ['question', 'document', 'content', 'createdAt'],
          properties: {
            question: {
              type: 'ref',
              ref: 'lex:com.atproto.repo.strongRef',
              description: 'The question being answered.',
            },
            document: {
              type: 'string',
              format: 'at-uri',
              description: 'The document the question was asked on.',
            },
            content: {
              type: 'ref',
              ref: 'lex:pub.leaflet.pages.linearDocument',
              description: "The answer's blocks.",
            },
            createdAt: {
              type: 'string',
              format: 'datetime',
            },
          },
        },
      },
    },
  },
  PubLeafletInteractionsCommentAuthorModeration: {
    lexicon: 1,
    id: 'pub.leaflet.interactions.commentAuthorModeration',
    defs: {
      main: {
        type: 'record',
        key: 'any',
        description:
          "Declares which comments on a document its author hid. Lives in the document's repo, with a record key matching the document's. A hidden comment is not shown on the document; replies to it still are.",
        record: {
          type: 'object',
          required: ['subject', 'hidden'],
          properties: {
            subject: {
              type: 'string',
              format: 'at-uri',
              description: 'The document whose comments this record moderates.',
            },
            hidden: {
              type: 'array',
              maxLength: 500,
              description:
                'pub.leaflet.comment records never shown on the document.',
              items: {
                type: 'string',
                format: 'at-uri',
              },
            },
          },
        },
      },
    },
  },
  PubLeafletInteractionsQuestion: {
    lexicon: 1,
    id: 'pub.leaflet.interactions.question',
    defs: {
      main: {
        type: 'record',
        key: 'tid',
        description:
          "A public question asked of a document's author, shown on the document once the author answers (pub.leaflet.interactions.answer) or accepts it (pub.leaflet.interactions.questionVisibility)",
        record: {
          type: 'object',
          required: ['subject', 'plaintext', 'createdAt'],
          properties: {
            subject: {
              type: 'string',
              format: 'at-uri',
              description: 'The document the question is asked on.',
            },
            block: {
              type: 'string',
              maxLength: 100,
              description:
                'The key of the pub.leaflet.blocks.questions block on the subject this was submitted through, when the subject has more than one.',
            },
            plaintext: {
              type: 'string',
              maxLength: 10000,
              maxGraphemes: 1000,
            },
            facets: {
              type: 'array',
              items: {
                type: 'ref',
                ref: 'lex:pub.leaflet.richtext.facet',
              },
            },
            createdAt: {
              type: 'string',
              format: 'datetime',
            },
          },
        },
      },
    },
  },
  PubLeafletInteractionsQuestionVisibility: {
    lexicon: 1,
    id: 'pub.leaflet.interactions.questionVisibility',
    defs: {
      main: {
        type: 'record',
        key: 'any',
        description:
          "Declares which questions asked on a document the author accepted or hid. Lives in the document's repo, with a record key matching the document's. An answered question shows unless hidden; any other question is pending.",
        record: {
          type: 'object',
          required: ['subject', 'accepted', 'hidden'],
          properties: {
            subject: {
              type: 'string',
              format: 'at-uri',
              description:
                'The document whose questions this record moderates.',
            },
            accepted: {
              type: 'array',
              maxLength: 500,
              description:
                'pub.leaflet.interactions.question records shown on the document.',
              items: {
                type: 'string',
                format: 'at-uri',
              },
            },
            hidden: {
              type: 'array',
              maxLength: 500,
              description:
                'pub.leaflet.interactions.question records never shown on the document.',
              items: {
                type: 'string',
                format: 'at-uri',
              },
            },
          },
        },
      },
    },
  },
  PubLeafletInteractionsRecommend: {
    lexicon: 1,
    id: 'pub.leaflet.interactions.recommend',
    defs: {
      main: {
        type: 'record',
        key: 'tid',
        description: 'Record representing a recommend on a document',
        record: {
          type: 'object',
          required: ['subject', 'createdAt'],
          properties: {
            subject: {
              type: 'string',
              format: 'at-uri',
            },
            createdAt: {
              type: 'string',
              format: 'datetime',
            },
          },
        },
      },
    },
  },
  PubLeafletInteractionsReply: {
    lexicon: 1,
    id: 'pub.leaflet.interactions.reply',
    defs: {
      main: {
        type: 'record',
        key: 'tid',
        description:
          "Submits one of the author's own documents as a reply to another document",
        record: {
          type: 'object',
          required: ['subject', 'document', 'createdAt'],
          properties: {
            subject: {
              type: 'string',
              format: 'at-uri',
              description: 'The document being replied to.',
            },
            document: {
              type: 'string',
              format: 'at-uri',
              description:
                'The reply: a document in the same repo as this record.',
            },
            block: {
              type: 'string',
              maxLength: 100,
              description:
                'The key of the pub.leaflet.blocks.reply block on the subject this was submitted through, when the subject has more than one.',
            },
            createdAt: {
              type: 'string',
              format: 'datetime',
            },
          },
        },
      },
    },
  },
  PubLeafletInteractionsReplyVisibility: {
    lexicon: 1,
    id: 'pub.leaflet.interactions.replyVisibility',
    defs: {
      main: {
        type: 'record',
        key: 'any',
        description:
          "Declares which submitted replies are shown on a document. Lives in the document's repo, with a record key matching the document's.",
        record: {
          type: 'object',
          required: ['subject', 'allowed'],
          properties: {
            subject: {
              type: 'string',
              format: 'at-uri',
              description: 'The document whose replies this record moderates.',
            },
            allowed: {
              type: 'array',
              maxLength: 500,
              description:
                'The pub.leaflet.interactions.reply records shown on the document.',
              items: {
                type: 'string',
                format: 'at-uri',
              },
            },
          },
        },
      },
    },
  },
  PubLeafletPagesCanvas: {
    lexicon: 1,
    id: 'pub.leaflet.pages.canvas',
    defs: {
      main: {
        type: 'object',
        required: ['blocks'],
        properties: {
          id: {
            type: 'string',
          },
          blocks: {
            type: 'array',
            items: {
              type: 'ref',
              ref: 'lex:pub.leaflet.pages.canvas#block',
            },
          },
          mobileView: {
            type: 'string',
            knownValues: ['unconstrained', 'left', 'center'],
            description:
              "How a narrow viewport frames the canvas: the whole canvas scaled to fit the width (unconstrained, the default), or a phone-width area anchored to the canvas's left edge or centered on it, shown at up to 1:1.",
          },
          width: {
            type: 'integer',
            description:
              "Fixed canvas width in canvas px. With height, bounds the canvas: blocks are clipped to the area. Absent, the canvas grows with its content and is 1272px wide, or as wide as the inside of the publication's page (its theme's pageWidth) when it is one of a publication's pages.",
          },
          height: {
            type: 'integer',
            description: 'Fixed canvas height in canvas px; see width.',
          },
          lockViewerZoom: {
            type: 'boolean',
            description:
              'Viewers cannot zoom the canvas or scroll it sideways: no wheel, pinch, double-tap or zoom controls, and the initial framing (see mobileView) stays. Vertical scrolling is unaffected.',
          },
          theme: {
            type: 'ref',
            ref: 'lex:pub.leaflet.theme.page',
          },
          background: {
            type: 'ref',
            ref: 'lex:pub.leaflet.pages.canvas#background',
          },
          pattern: {
            type: 'string',
            knownValues: ['grid', 'dot', 'plain'],
            description:
              "The guide pattern drawn over the canvas's background, under its blocks. Absent, a canvas that grows with its content shows the grid and a fixed-size canvas is plain.",
          },
        },
      },
      background: {
        type: 'object',
        required: ['image'],
        description:
          'An image tiled across the canvas, under its guide pattern and blocks.',
        properties: {
          image: {
            type: 'blob',
            accept: ['image/*'],
            maxSize: 1000000,
          },
          width: {
            type: 'integer',
            description: 'Width of each tile in canvas px. Defaults to 500.',
          },
          opacity: {
            type: 'integer',
            minimum: 0,
            maximum: 100,
            description:
              'Opacity of the image as a percentage. Defaults to 100.',
          },
        },
      },
      block: {
        type: 'object',
        required: ['block', 'x', 'y', 'width'],
        properties: {
          block: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.blocks.iframe',
              'lex:pub.leaflet.blocks.html',
              'lex:pub.leaflet.blocks.text',
              'lex:pub.leaflet.blocks.table',
              'lex:pub.leaflet.blocks.blockquote',
              'lex:pub.leaflet.blocks.header',
              'lex:pub.leaflet.blocks.image',
              'lex:pub.leaflet.blocks.imageGallery',
              'lex:pub.leaflet.blocks.unorderedList',
              'lex:pub.leaflet.blocks.orderedList',
              'lex:pub.leaflet.blocks.website',
              'lex:pub.leaflet.blocks.math',
              'lex:pub.leaflet.blocks.code',
              'lex:pub.leaflet.blocks.horizontalRule',
              'lex:pub.leaflet.blocks.bskyPost',
              'lex:pub.leaflet.blocks.standardSitePost',
              'lex:pub.leaflet.blocks.standardSitePublication',
              'lex:pub.leaflet.blocks.page',
              'lex:pub.leaflet.blocks.embeddedCanvas',
              'lex:pub.leaflet.blocks.poll',
              'lex:pub.leaflet.blocks.button',
              'lex:pub.leaflet.blocks.postsList',
              'lex:pub.leaflet.blocks.signup',
              'lex:pub.leaflet.blocks.recommendedPubs',
              'lex:pub.leaflet.blocks.reply',
              'lex:pub.leaflet.blocks.questions',
              'lex:pub.leaflet.blocks.membersOnlyDelimiter',
              'lex:pub.leaflet.blocks.postHeader',
              'lex:pub.leaflet.blocks.drawing',
              'lex:pub.leaflet.pages.linearDocument',
            ],
            description:
              'A single block, or a linear document: blocks grouped in reading order that are positioned, sized and rotated on the canvas as one.',
          },
          x: {
            type: 'integer',
          },
          y: {
            type: 'integer',
          },
          width: {
            type: 'integer',
          },
          height: {
            type: 'integer',
          },
          rotation: {
            type: 'integer',
            description: 'The rotation of the block in degrees',
          },
          stackOrder: {
            type: 'string',
            description:
              'Fractional index ordering this block against its siblings on the z axis. Blocks without one stack below every block with one, ordered by position.',
          },
          alignment: {
            type: 'string',
            description:
              "Alignment of a single block's content. A linear document's blocks carry their own.",
            knownValues: [
              'lex:pub.leaflet.pages.linearDocument#textAlignLeft',
              'lex:pub.leaflet.pages.linearDocument#textAlignCenter',
              'lex:pub.leaflet.pages.linearDocument#textAlignRight',
              'lex:pub.leaflet.pages.linearDocument#textAlignJustify',
            ],
          },
        },
      },
      textAlignLeft: {
        type: 'token',
      },
      textAlignCenter: {
        type: 'token',
      },
      textAlignRight: {
        type: 'token',
      },
      quote: {
        type: 'object',
        required: ['start', 'end'],
        properties: {
          start: {
            type: 'ref',
            ref: 'lex:pub.leaflet.pages.canvas#position',
          },
          end: {
            type: 'ref',
            ref: 'lex:pub.leaflet.pages.canvas#position',
          },
        },
      },
      position: {
        type: 'object',
        required: ['block', 'offset'],
        properties: {
          block: {
            type: 'array',
            items: {
              type: 'integer',
            },
          },
          offset: {
            type: 'integer',
          },
        },
      },
    },
  },
  PubLeafletPagesLinearDocument: {
    lexicon: 1,
    id: 'pub.leaflet.pages.linearDocument',
    defs: {
      main: {
        type: 'object',
        required: ['blocks'],
        properties: {
          id: {
            type: 'string',
          },
          blocks: {
            type: 'array',
            items: {
              type: 'ref',
              ref: 'lex:pub.leaflet.pages.linearDocument#block',
            },
          },
          theme: {
            type: 'ref',
            ref: 'lex:pub.leaflet.theme.page',
          },
        },
      },
      block: {
        type: 'object',
        required: ['block'],
        properties: {
          block: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.blocks.iframe',
              'lex:pub.leaflet.blocks.html',
              'lex:pub.leaflet.blocks.text',
              'lex:pub.leaflet.blocks.table',
              'lex:pub.leaflet.blocks.blockquote',
              'lex:pub.leaflet.blocks.header',
              'lex:pub.leaflet.blocks.image',
              'lex:pub.leaflet.blocks.imageGallery',
              'lex:pub.leaflet.blocks.unorderedList',
              'lex:pub.leaflet.blocks.orderedList',
              'lex:pub.leaflet.blocks.website',
              'lex:pub.leaflet.blocks.math',
              'lex:pub.leaflet.blocks.code',
              'lex:pub.leaflet.blocks.horizontalRule',
              'lex:pub.leaflet.blocks.bskyPost',
              'lex:pub.leaflet.blocks.standardSitePost',
              'lex:pub.leaflet.blocks.standardSitePublication',
              'lex:pub.leaflet.blocks.page',
              'lex:pub.leaflet.blocks.embeddedCanvas',
              'lex:pub.leaflet.blocks.poll',
              'lex:pub.leaflet.blocks.button',
              'lex:pub.leaflet.blocks.postsList',
              'lex:pub.leaflet.blocks.signup',
              'lex:pub.leaflet.blocks.recommendedPubs',
              'lex:pub.leaflet.blocks.reply',
              'lex:pub.leaflet.blocks.questions',
              'lex:pub.leaflet.blocks.membersOnlyDelimiter',
              'lex:pub.leaflet.blocks.postHeader',
              'lex:pub.leaflet.blocks.drawing',
            ],
          },
          alignment: {
            type: 'string',
            knownValues: [
              'lex:pub.leaflet.pages.linearDocument#textAlignLeft',
              'lex:pub.leaflet.pages.linearDocument#textAlignCenter',
              'lex:pub.leaflet.pages.linearDocument#textAlignRight',
              'lex:pub.leaflet.pages.linearDocument#textAlignJustify',
            ],
          },
        },
      },
      textAlignLeft: {
        type: 'token',
      },
      textAlignCenter: {
        type: 'token',
      },
      textAlignRight: {
        type: 'token',
      },
      textAlignJustify: {
        type: 'token',
      },
      quote: {
        type: 'object',
        required: ['start', 'end'],
        properties: {
          start: {
            type: 'ref',
            ref: 'lex:pub.leaflet.pages.linearDocument#position',
          },
          end: {
            type: 'ref',
            ref: 'lex:pub.leaflet.pages.linearDocument#position',
          },
        },
      },
      position: {
        type: 'object',
        required: ['block', 'offset'],
        properties: {
          block: {
            type: 'array',
            items: {
              type: 'integer',
            },
          },
          offset: {
            type: 'integer',
          },
        },
      },
    },
  },
  PubLeafletPollDefinition: {
    lexicon: 1,
    id: 'pub.leaflet.poll.definition',
    defs: {
      main: {
        type: 'record',
        key: 'tid',
        description: 'Record declaring a poll',
        record: {
          type: 'object',
          required: ['name', 'options'],
          properties: {
            name: {
              type: 'string',
              maxLength: 500,
              maxGraphemes: 100,
            },
            options: {
              type: 'array',
              items: {
                type: 'ref',
                ref: 'lex:pub.leaflet.poll.definition#option',
              },
            },
            endDate: {
              type: 'string',
              format: 'datetime',
            },
          },
        },
      },
      option: {
        type: 'object',
        properties: {
          text: {
            type: 'string',
            maxLength: 500,
            maxGraphemes: 50,
          },
        },
      },
    },
  },
  PubLeafletPollVote: {
    lexicon: 1,
    id: 'pub.leaflet.poll.vote',
    defs: {
      main: {
        type: 'record',
        key: 'tid',
        description: 'Record declaring a vote on a poll',
        record: {
          type: 'object',
          required: ['poll', 'option'],
          properties: {
            poll: {
              type: 'ref',
              ref: 'lex:com.atproto.repo.strongRef',
            },
            option: {
              type: 'array',
              items: {
                type: 'string',
              },
            },
          },
        },
      },
    },
  },
  PubLeafletPublication: {
    lexicon: 1,
    id: 'pub.leaflet.publication',
    defs: {
      main: {
        type: 'record',
        key: 'tid',
        description: 'Record declaring a publication',
        record: {
          type: 'object',
          required: ['name'],
          properties: {
            name: {
              type: 'string',
              maxLength: 2000,
            },
            base_path: {
              type: 'string',
            },
            description: {
              type: 'string',
              maxLength: 2000,
            },
            icon: {
              type: 'blob',
              accept: ['image/*'],
              maxSize: 1000000,
            },
            theme: {
              type: 'ref',
              ref: 'lex:pub.leaflet.publication#theme',
            },
            preferences: {
              type: 'ref',
              ref: 'lex:pub.leaflet.publication#preferences',
            },
          },
        },
      },
      preferences: {
        type: 'object',
        properties: {
          showInDiscover: {
            type: 'boolean',
            default: true,
          },
          showComments: {
            type: 'boolean',
            default: true,
          },
          showMentions: {
            type: 'boolean',
            default: true,
          },
          showPrevNext: {
            type: 'boolean',
            default: true,
          },
          showFirstLast: {
            type: 'boolean',
            default: false,
          },
          prevNextDirection: {
            type: 'string',
            knownValues: ['ltr', 'rtl'],
            default: 'rtl',
          },
          showRecommends: {
            type: 'boolean',
            default: true,
          },
          showOtherPublicationsInTags: {
            type: 'boolean',
            default: true,
          },
        },
      },
      theme: {
        type: 'object',
        properties: {
          backgroundColor: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.theme.color#rgba',
              'lex:pub.leaflet.theme.color#rgb',
            ],
          },
          backgroundImage: {
            type: 'ref',
            ref: 'lex:pub.leaflet.theme.backgroundImage',
          },
          wordmark: {
            type: 'ref',
            ref: 'lex:pub.leaflet.theme.wordmark',
          },
          pageWidth: {
            type: 'integer',
            minimum: 0,
            maximum: 1600,
          },
          primary: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.theme.color#rgba',
              'lex:pub.leaflet.theme.color#rgb',
            ],
          },
          pageBackground: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.theme.color#rgba',
              'lex:pub.leaflet.theme.color#rgb',
            ],
          },
          showPageBackground: {
            type: 'boolean',
            default: false,
          },
          accentBackground: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.theme.color#rgba',
              'lex:pub.leaflet.theme.color#rgb',
            ],
          },
          accentText: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.theme.color#rgba',
              'lex:pub.leaflet.theme.color#rgb',
            ],
          },
          dark: {
            type: 'ref',
            ref: 'lex:pub.leaflet.publication#darkTheme',
            description:
              'Colors for readers whose system is in dark mode. Without them the theme looks the same for everyone.',
          },
          headingFont: {
            type: 'string',
            maxLength: 100,
          },
          bodyFont: {
            type: 'string',
            maxLength: 100,
          },
        },
      },
      darkTheme: {
        type: 'object',
        required: [
          'backgroundColor',
          'pageBackground',
          'primary',
          'accentBackground',
          'accentText',
        ],
        properties: {
          backgroundColor: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.theme.color#rgba',
              'lex:pub.leaflet.theme.color#rgb',
            ],
          },
          pageBackground: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.theme.color#rgba',
              'lex:pub.leaflet.theme.color#rgb',
            ],
          },
          primary: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.theme.color#rgba',
              'lex:pub.leaflet.theme.color#rgb',
            ],
          },
          accentBackground: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.theme.color#rgba',
              'lex:pub.leaflet.theme.color#rgb',
            ],
          },
          accentText: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.theme.color#rgba',
              'lex:pub.leaflet.theme.color#rgb',
            ],
          },
        },
      },
    },
  },
  PubLeafletPublicationPage: {
    lexicon: 1,
    id: 'pub.leaflet.publicationPage',
    defs: {
      main: {
        type: 'record',
        key: 'any',
        description:
          'A static page belonging to a publication (e.g. about / contact). The rkey is derived from the page path slug.',
        record: {
          type: 'object',
          required: ['publication', 'path', 'content'],
          properties: {
            publication: {
              type: 'string',
              format: 'at-uri',
            },
            path: {
              type: 'string',
            },
            title: {
              type: 'string',
              maxLength: 2000,
            },
            publishedAt: {
              type: 'string',
              format: 'datetime',
            },
            content: {
              type: 'ref',
              ref: 'lex:pub.leaflet.content',
            },
          },
        },
      },
    },
  },
  PubLeafletRichtextFacet: {
    lexicon: 1,
    id: 'pub.leaflet.richtext.facet',
    defs: {
      main: {
        type: 'object',
        description: 'Annotation of a sub-string within rich text.',
        required: ['index', 'features'],
        properties: {
          index: {
            type: 'ref',
            ref: 'lex:pub.leaflet.richtext.facet#byteSlice',
          },
          features: {
            type: 'array',
            items: {
              type: 'union',
              refs: [
                'lex:pub.leaflet.richtext.facet#link',
                'lex:pub.leaflet.richtext.facet#didMention',
                'lex:pub.leaflet.richtext.facet#atMention',
                'lex:pub.leaflet.richtext.facet#code',
                'lex:pub.leaflet.richtext.facet#highlight',
                'lex:pub.leaflet.richtext.facet#underline',
                'lex:pub.leaflet.richtext.facet#strikethrough',
                'lex:pub.leaflet.richtext.facet#id',
                'lex:pub.leaflet.richtext.facet#bold',
                'lex:pub.leaflet.richtext.facet#italic',
                'lex:pub.leaflet.richtext.facet#footnote',
              ],
            },
          },
        },
      },
      byteSlice: {
        type: 'object',
        description:
          'Specifies the sub-string range a facet feature applies to. Start index is inclusive, end index is exclusive. Indices are zero-indexed, counting bytes of the UTF-8 encoded text. NOTE: some languages, like Javascript, use UTF-16 or Unicode codepoints for string slice indexing; in these languages, convert to byte arrays before working with facets.',
        required: ['byteStart', 'byteEnd'],
        properties: {
          byteStart: {
            type: 'integer',
            minimum: 0,
          },
          byteEnd: {
            type: 'integer',
            minimum: 0,
          },
        },
      },
      link: {
        type: 'object',
        description:
          'Facet feature for a URL. The text URL may have been simplified or truncated, but the facet reference should be a complete URL.',
        required: ['uri'],
        properties: {
          uri: {
            type: 'string',
          },
        },
      },
      didMention: {
        type: 'object',
        description: 'Facet feature for mentioning a did.',
        required: ['did'],
        properties: {
          did: {
            type: 'string',
            format: 'did',
          },
        },
      },
      atMention: {
        type: 'object',
        description: 'Facet feature for mentioning an AT URI.',
        required: ['atURI'],
        properties: {
          atURI: {
            type: 'string',
            format: 'uri',
          },
          href: {
            type: 'string',
            format: 'uri',
          },
        },
      },
      code: {
        type: 'object',
        description: 'Facet feature for inline code.',
        required: [],
        properties: {},
      },
      highlight: {
        type: 'object',
        description: 'Facet feature for highlighted text.',
        required: [],
        properties: {
          color: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.theme.color#rgba',
              'lex:pub.leaflet.theme.color#rgb',
            ],
          },
        },
      },
      underline: {
        type: 'object',
        description: 'Facet feature for underline markup',
        required: [],
        properties: {},
      },
      strikethrough: {
        type: 'object',
        description: 'Facet feature for strikethrough markup',
        required: [],
        properties: {},
      },
      id: {
        type: 'object',
        description:
          'Facet feature for an identifier. Used for linking to a segment',
        required: [],
        properties: {
          id: {
            type: 'string',
          },
        },
      },
      bold: {
        type: 'object',
        description: 'Facet feature for bold text',
        required: [],
        properties: {},
      },
      italic: {
        type: 'object',
        description: 'Facet feature for italic text',
        required: [],
        properties: {},
      },
      footnote: {
        type: 'object',
        description: 'Facet feature for a footnote reference',
        required: ['footnoteId', 'contentPlaintext'],
        properties: {
          footnoteId: {
            type: 'string',
          },
          contentPlaintext: {
            type: 'string',
          },
          contentFacets: {
            type: 'array',
            items: {
              type: 'ref',
              ref: 'lex:pub.leaflet.richtext.facet#main',
            },
          },
        },
      },
    },
  },
  PubLeafletThemeBackgroundImage: {
    lexicon: 1,
    id: 'pub.leaflet.theme.backgroundImage',
    defs: {
      main: {
        type: 'object',
        required: ['image'],
        properties: {
          image: {
            type: 'blob',
            accept: ['image/*'],
            maxSize: 1000000,
          },
          width: {
            type: 'integer',
          },
          repeat: {
            type: 'boolean',
          },
        },
      },
    },
  },
  PubLeafletThemeColor: {
    lexicon: 1,
    id: 'pub.leaflet.theme.color',
    defs: {
      rgba: {
        type: 'object',
        required: ['r', 'g', 'b', 'a'],
        properties: {
          r: {
            type: 'integer',
            maximum: 255,
            minimum: 0,
          },
          g: {
            type: 'integer',
            maximum: 255,
            minimum: 0,
          },
          b: {
            type: 'integer',
            maximum: 255,
            minimum: 0,
          },
          a: {
            type: 'integer',
            maximum: 100,
            minimum: 0,
          },
        },
      },
      rgb: {
        type: 'object',
        required: ['r', 'g', 'b'],
        properties: {
          r: {
            type: 'integer',
            maximum: 255,
            minimum: 0,
          },
          g: {
            type: 'integer',
            maximum: 255,
            minimum: 0,
          },
          b: {
            type: 'integer',
            maximum: 255,
            minimum: 0,
          },
        },
      },
    },
  },
  PubLeafletThemePage: {
    lexicon: 1,
    id: 'pub.leaflet.theme.page',
    defs: {
      main: {
        type: 'object',
        description:
          "Colors a single page overrides. Each absent color is inherited from the document's or publication's light theme.",
        properties: {
          pageBackground: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.theme.color#rgba',
              'lex:pub.leaflet.theme.color#rgb',
            ],
          },
          primary: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.theme.color#rgba',
              'lex:pub.leaflet.theme.color#rgb',
            ],
          },
          accentBackground: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.theme.color#rgba',
              'lex:pub.leaflet.theme.color#rgb',
            ],
          },
          accentText: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.theme.color#rgba',
              'lex:pub.leaflet.theme.color#rgb',
            ],
          },
          dark: {
            type: 'ref',
            ref: 'lex:pub.leaflet.theme.page#dark',
            description:
              'Colors for readers whose system is in dark mode. Without them the page looks the same for everyone, even if the document or publication has a dark theme.',
          },
        },
      },
      dark: {
        type: 'object',
        required: [
          'pageBackground',
          'primary',
          'accentBackground',
          'accentText',
        ],
        properties: {
          pageBackground: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.theme.color#rgba',
              'lex:pub.leaflet.theme.color#rgb',
            ],
          },
          primary: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.theme.color#rgba',
              'lex:pub.leaflet.theme.color#rgb',
            ],
          },
          accentBackground: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.theme.color#rgba',
              'lex:pub.leaflet.theme.color#rgb',
            ],
          },
          accentText: {
            type: 'union',
            refs: [
              'lex:pub.leaflet.theme.color#rgba',
              'lex:pub.leaflet.theme.color#rgb',
            ],
          },
        },
      },
    },
  },
  PubLeafletThemeWordmark: {
    lexicon: 1,
    id: 'pub.leaflet.theme.wordmark',
    defs: {
      main: {
        type: 'object',
        required: ['image'],
        properties: {
          image: {
            type: 'blob',
            accept: ['image/*'],
            maxSize: 1000000,
          },
          width: {
            type: 'integer',
          },
          aspectRatio: {
            type: 'ref',
            ref: 'lex:pub.leaflet.theme.wordmark#aspectRatio',
          },
        },
      },
      aspectRatio: {
        type: 'object',
        required: ['width', 'height'],
        properties: {
          width: {
            type: 'integer',
          },
          height: {
            type: 'integer',
          },
        },
      },
    },
  },
  SiteStandardDocument: {
    defs: {
      main: {
        key: 'tid',
        record: {
          properties: {
            bskyPostRef: {
              ref: 'lex:com.atproto.repo.strongRef',
              type: 'ref',
            },
            content: {
              closed: false,
              refs: ['lex:pub.leaflet.content'],
              type: 'union',
            },
            contributors: {
              type: 'array',
              items: {
                ref: 'lex:site.standard.document#contributor',
                type: 'ref',
              },
            },
            coverImage: {
              accept: ['image/*'],
              maxSize: 1000000,
              type: 'blob',
            },
            description: {
              maxGraphemes: 3000,
              maxLength: 30000,
              type: 'string',
            },
            path: {
              description:
                'combine with the publication url or the document site to construct a full url to the document',
              type: 'string',
            },
            publishedAt: {
              format: 'datetime',
              type: 'string',
            },
            site: {
              description:
                'URI to the site or publication this document belongs to. Supports both AT-URIs (at://did/collection/rkey) for publication references and HTTPS URLs (https://example.com) for standalone documents or external sites.',
              format: 'uri',
              type: 'string',
            },
            tags: {
              items: {
                maxGraphemes: 50,
                maxLength: 100,
                type: 'string',
              },
              type: 'array',
            },
            textContent: {
              type: 'string',
            },
            theme: {
              description:
                'Theme for standalone documents. For documents in publications, theme is inherited from the publication.',
              ref: 'lex:pub.leaflet.publication#theme',
              type: 'ref',
            },
            title: {
              maxGraphemes: 500,
              maxLength: 5000,
              type: 'string',
            },
            preferences: {
              type: 'union',
              refs: ['lex:pub.leaflet.publication#preferences'],
              closed: false,
            },
            updatedAt: {
              format: 'datetime',
              type: 'string',
            },
          },
          required: ['site', 'title', 'publishedAt'],
          type: 'object',
        },
        type: 'record',
      },
      contributor: {
        type: 'object',
        required: ['did'],
        properties: {
          did: {
            type: 'string',
            format: 'did',
          },
          role: {
            type: 'string',
            maxLength: 1000,
            maxGraphemes: 100,
          },
          displayName: {
            type: 'string',
            maxLength: 1000,
            maxGraphemes: 100,
          },
        },
      },
    },
    id: 'site.standard.document',
    lexicon: 1,
  },
  SiteStandardGraphRecommend: {
    id: 'site.standard.graph.recommend',
    defs: {
      main: {
        key: 'tid',
        type: 'record',
        record: {
          type: 'object',
          required: ['document', 'createdAt'],
          properties: {
            document: {
              type: 'string',
              format: 'at-uri',
              description:
                'AT-URI reference to the document record being recommended (ex: at://did:plc:abc123/site.standard.document/xyz789).',
            },
            createdAt: {
              type: 'string',
              format: 'datetime',
            },
          },
        },
        description: 'Record declaring a recommendation of a document.',
      },
    },
    lexicon: 1,
  },
  SiteStandardGraphSubscription: {
    defs: {
      main: {
        description: 'Record declaring a subscription to a publication',
        key: 'tid',
        record: {
          properties: {
            publication: {
              format: 'at-uri',
              type: 'string',
            },
          },
          required: ['publication'],
          type: 'object',
        },
        type: 'record',
      },
    },
    id: 'site.standard.graph.subscription',
    lexicon: 1,
  },
  SiteStandardPublication: {
    defs: {
      main: {
        key: 'tid',
        record: {
          properties: {
            basicTheme: {
              ref: 'lex:site.standard.theme.basic',
              type: 'ref',
            },
            theme: {
              type: 'union',
              refs: ['lex:pub.leaflet.publication#theme'],
            },
            description: {
              maxGraphemes: 300,
              maxLength: 3000,
              type: 'string',
            },
            icon: {
              accept: ['image/*'],
              maxSize: 1000000,
              type: 'blob',
            },
            name: {
              maxGraphemes: 128,
              maxLength: 1280,
              type: 'string',
            },
            preferences: {
              ref: 'lex:site.standard.publication#preferences',
              type: 'ref',
            },
            url: {
              format: 'uri',
              type: 'string',
            },
          },
          required: ['url', 'name'],
          type: 'object',
        },
        type: 'record',
      },
      preferences: {
        properties: {
          showInDiscover: {
            default: true,
            type: 'boolean',
          },
          showComments: {
            default: true,
            type: 'boolean',
          },
          showMentions: {
            default: true,
            type: 'boolean',
          },
          showPrevNext: {
            default: false,
            type: 'boolean',
          },
          showFirstLast: {
            default: false,
            type: 'boolean',
          },
          prevNextDirection: {
            default: 'rtl',
            knownValues: ['ltr', 'rtl'],
            type: 'string',
          },
          showRecommends: {
            default: true,
            type: 'boolean',
          },
          showOtherPublicationsInTags: {
            default: true,
            type: 'boolean',
          },
        },
        type: 'object',
      },
    },
    id: 'site.standard.publication',
    lexicon: 1,
  },
  SiteStandardThemeBasic: {
    defs: {
      main: {
        properties: {
          accent: {
            refs: ['lex:site.standard.theme.color#rgb'],
            type: 'union',
          },
          accentForeground: {
            refs: ['lex:site.standard.theme.color#rgb'],
            type: 'union',
          },
          background: {
            refs: ['lex:site.standard.theme.color#rgb'],
            type: 'union',
          },
          foreground: {
            refs: ['lex:site.standard.theme.color#rgb'],
            type: 'union',
          },
        },
        required: ['background', 'foreground', 'accent', 'accentForeground'],
        type: 'object',
      },
    },
    id: 'site.standard.theme.basic',
    lexicon: 1,
  },
  SiteStandardThemeColor: {
    lexicon: 1,
    id: 'site.standard.theme.color',
    defs: {
      rgb: {
        type: 'object',
        required: ['r', 'g', 'b'],
        properties: {
          r: {
            type: 'integer',
            minimum: 0,
            maximum: 255,
          },
          g: {
            type: 'integer',
            minimum: 0,
            maximum: 255,
          },
          b: {
            type: 'integer',
            minimum: 0,
            maximum: 255,
          },
        },
      },
      rgba: {
        type: 'object',
        required: ['r', 'g', 'b', 'a'],
        properties: {
          r: {
            type: 'integer',
            minimum: 0,
            maximum: 255,
          },
          g: {
            type: 'integer',
            minimum: 0,
            maximum: 255,
          },
          b: {
            type: 'integer',
            minimum: 0,
            maximum: 255,
          },
          a: {
            type: 'integer',
            minimum: 0,
            maximum: 100,
          },
        },
      },
    },
  },
} as const satisfies Record<string, LexiconDoc>
export const schemas = Object.values(schemaDict) satisfies LexiconDoc[]
export const lexicons: Lexicons = new Lexicons(schemas)

export function validate<T extends { $type: string }>(
  v: unknown,
  id: string,
  hash: string,
  requiredType: true,
): ValidationResult<T>
export function validate<T extends { $type?: string }>(
  v: unknown,
  id: string,
  hash: string,
  requiredType?: false,
): ValidationResult<T>
export function validate(
  v: unknown,
  id: string,
  hash: string,
  requiredType?: boolean,
): ValidationResult {
  return (requiredType ? is$typed : maybe$typed)(v, id, hash)
    ? lexicons.validate(`${id}#${hash}`, v)
    : {
        success: false,
        error: new ValidationError(
          `Must be an object with "${hash === 'main' ? id : `${id}#${hash}`}" $type property`,
        ),
      }
}

export const ids = {
  AppBskyActorProfile: 'app.bsky.actor.profile',
  ComAtprotoLabelDefs: 'com.atproto.label.defs',
  ComAtprotoRepoApplyWrites: 'com.atproto.repo.applyWrites',
  ComAtprotoRepoCreateRecord: 'com.atproto.repo.createRecord',
  ComAtprotoRepoDefs: 'com.atproto.repo.defs',
  ComAtprotoRepoDeleteRecord: 'com.atproto.repo.deleteRecord',
  ComAtprotoRepoDescribeRepo: 'com.atproto.repo.describeRepo',
  ComAtprotoRepoGetRecord: 'com.atproto.repo.getRecord',
  ComAtprotoRepoImportRepo: 'com.atproto.repo.importRepo',
  ComAtprotoRepoListMissingBlobs: 'com.atproto.repo.listMissingBlobs',
  ComAtprotoRepoListRecords: 'com.atproto.repo.listRecords',
  ComAtprotoRepoPutRecord: 'com.atproto.repo.putRecord',
  ComAtprotoRepoStrongRef: 'com.atproto.repo.strongRef',
  ComAtprotoRepoUploadBlob: 'com.atproto.repo.uploadBlob',
  PartsPageEmbedCtx: 'parts.page.embed.ctx',
  PartsPageMentionConfig: 'parts.page.mention.config',
  PartsPageMentionSearch: 'parts.page.mention.search',
  PartsPageMentionService: 'parts.page.mention.service',
  PubLeafletAudience: 'pub.leaflet.audience',
  PubLeafletBlocksBlockquote: 'pub.leaflet.blocks.blockquote',
  PubLeafletBlocksBskyPost: 'pub.leaflet.blocks.bskyPost',
  PubLeafletBlocksButton: 'pub.leaflet.blocks.button',
  PubLeafletBlocksCode: 'pub.leaflet.blocks.code',
  PubLeafletBlocksDrawing: 'pub.leaflet.blocks.drawing',
  PubLeafletBlocksEmbeddedCanvas: 'pub.leaflet.blocks.embeddedCanvas',
  PubLeafletBlocksHeader: 'pub.leaflet.blocks.header',
  PubLeafletBlocksHorizontalRule: 'pub.leaflet.blocks.horizontalRule',
  PubLeafletBlocksHtml: 'pub.leaflet.blocks.html',
  PubLeafletBlocksIframe: 'pub.leaflet.blocks.iframe',
  PubLeafletBlocksImage: 'pub.leaflet.blocks.image',
  PubLeafletBlocksImageGallery: 'pub.leaflet.blocks.imageGallery',
  PubLeafletBlocksMath: 'pub.leaflet.blocks.math',
  PubLeafletBlocksMembersOnlyDelimiter:
    'pub.leaflet.blocks.membersOnlyDelimiter',
  PubLeafletBlocksOrderedList: 'pub.leaflet.blocks.orderedList',
  PubLeafletBlocksPage: 'pub.leaflet.blocks.page',
  PubLeafletBlocksPoll: 'pub.leaflet.blocks.poll',
  PubLeafletBlocksPostHeader: 'pub.leaflet.blocks.postHeader',
  PubLeafletBlocksPostsList: 'pub.leaflet.blocks.postsList',
  PubLeafletBlocksQuestions: 'pub.leaflet.blocks.questions',
  PubLeafletBlocksRecommendedPubs: 'pub.leaflet.blocks.recommendedPubs',
  PubLeafletBlocksReply: 'pub.leaflet.blocks.reply',
  PubLeafletBlocksSignup: 'pub.leaflet.blocks.signup',
  PubLeafletBlocksStandardSitePost: 'pub.leaflet.blocks.standardSitePost',
  PubLeafletBlocksStandardSitePublication:
    'pub.leaflet.blocks.standardSitePublication',
  PubLeafletBlocksTable: 'pub.leaflet.blocks.table',
  PubLeafletBlocksText: 'pub.leaflet.blocks.text',
  PubLeafletBlocksUnorderedList: 'pub.leaflet.blocks.unorderedList',
  PubLeafletBlocksWebsite: 'pub.leaflet.blocks.website',
  PubLeafletComment: 'pub.leaflet.comment',
  PubLeafletContent: 'pub.leaflet.content',
  PubLeafletDocument: 'pub.leaflet.document',
  PubLeafletGraphRecommendations: 'pub.leaflet.graph.recommendations',
  PubLeafletGraphSubscription: 'pub.leaflet.graph.subscription',
  PubLeafletInteractionsAnswer: 'pub.leaflet.interactions.answer',
  PubLeafletInteractionsCommentAuthorModeration:
    'pub.leaflet.interactions.commentAuthorModeration',
  PubLeafletInteractionsQuestion: 'pub.leaflet.interactions.question',
  PubLeafletInteractionsQuestionVisibility:
    'pub.leaflet.interactions.questionVisibility',
  PubLeafletInteractionsRecommend: 'pub.leaflet.interactions.recommend',
  PubLeafletInteractionsReply: 'pub.leaflet.interactions.reply',
  PubLeafletInteractionsReplyVisibility:
    'pub.leaflet.interactions.replyVisibility',
  PubLeafletPagesCanvas: 'pub.leaflet.pages.canvas',
  PubLeafletPagesLinearDocument: 'pub.leaflet.pages.linearDocument',
  PubLeafletPollDefinition: 'pub.leaflet.poll.definition',
  PubLeafletPollVote: 'pub.leaflet.poll.vote',
  PubLeafletPublication: 'pub.leaflet.publication',
  PubLeafletPublicationPage: 'pub.leaflet.publicationPage',
  PubLeafletRichtextFacet: 'pub.leaflet.richtext.facet',
  PubLeafletThemeBackgroundImage: 'pub.leaflet.theme.backgroundImage',
  PubLeafletThemeColor: 'pub.leaflet.theme.color',
  PubLeafletThemePage: 'pub.leaflet.theme.page',
  PubLeafletThemeWordmark: 'pub.leaflet.theme.wordmark',
  SiteStandardDocument: 'site.standard.document',
  SiteStandardGraphRecommend: 'site.standard.graph.recommend',
  SiteStandardGraphSubscription: 'site.standard.graph.subscription',
  SiteStandardPublication: 'site.standard.publication',
  SiteStandardThemeBasic: 'site.standard.theme.basic',
  SiteStandardThemeColor: 'site.standard.theme.color',
} as const
