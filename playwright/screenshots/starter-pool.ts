// Starter-world collections and questions used by the user-guide capture (#563).
// Generated from data/seed-source/collections/public/starter-<world>.json and the starter items in data/seed-source/items.
// Each capture scenario picks its question by ID from here, never by button position.
// GUIDE_COLLECTIONS (below) holds the three public collections the collection walkthroughs open; their items are
// reserved by id only, so the duplicate-stem guard does not compare their stems with the starter questions.

/** The eight starter-world names. Their public "Starter:" collections are retired (#1120); only their questions remain. */
export type StarterWorld = "flags" | "genai" | "space" | "animals" | "food" | "time" | "body" | "places";

/**
 * Public repo-managed collections the guide opens for the collection walkthroughs (#1120). They are not the retired
 * "Starter:" collections, which are private after Seed Sync.
 */
export const GUIDE_COLLECTIONS = {
  detail: {
    id: "8f9b8c14-8d30-4d94-9b20-4c7bb7f7f511",
    itemIds: ["8fa4a171-1328-4e98-9048-c98edddaff2f", "b9aaa60d-33ec-4b02-b313-3720665a01f9", "ab50d87c-eb2a-4953-a34b-f2c6facaa139", "9c536e25-e9e7-4356-b675-52d729469441", "365b5b12-6803-48e9-b907-2b40c1d487f5"],
  },
  flashcards: {
    id: "c7a1d3e5-4f82-4b96-a0e3-2d8f1c5b9a47",
    itemIds: ["b53d581f-479c-8ae0-b580-3c79f780fd1e", "fff0b231-4e3c-6921-2649-004a0aac3a3f", "d8d09235-becb-5cf1-fafb-313e37a8104a", "3feb3e03-6991-af5f-4a17-4e436b35de42", "d15f76c0-af26-8475-5a49-9d6f0f16f1f1", "9ea7d936-60ac-3d02-b9ff-15dd9b7bca61", "5c0c7cc1-6ff6-b73f-f1e2-d990641e0895", "b88dc851-d1e3-8878-870b-0c1160eb1c96", "fe08c323-0f97-7069-fe86-1103cb5ed7b4", "a25302c1-8045-9520-689e-53e0afcf63ea", "1c950c26-1f0d-f08d-577c-7feeac9abde0", "4f53104e-6560-b090-aae6-bbce86cb5184", "27a67a6a-dc3d-f662-ab6c-0a0e850e52f0", "2ecbf211-93e8-4818-e87e-4d4ba77f240a", "0bf70b81-1fe0-c450-b921-b27471a524a6", "0e1fe5f6-2404-1c5e-93c6-6d44ec9ca7cb", "4bed4b7a-43e7-12f0-3278-9eeecd0a5a55", "8f180f78-ee5a-d764-6ba2-eb82e0f34243", "927f1cd2-3408-2214-7065-6f067467901d", "92bbcacc-8268-dd5d-8109-51b95785a6f4", "d98362b1-8a5e-d4d8-c7d0-f4de8c817425", "1c44e798-8e86-fa20-4676-f97301348eb8", "bc45a6d6-61bd-0914-c43e-174a77181e9c", "de11e142-2c71-277e-a0d1-c0c5bfbe1ac2", "955b1be6-fe05-2bbe-6917-28ebbb5b9beb", "f2bc1025-17a6-2335-b244-42b07ef97358", "786f9ef2-d6f7-058f-919b-b1cb9c20e03f", "29792d36-9f01-75e5-c5f1-4c5604a5de80", "b954263b-02ee-bce6-3cac-0b386adef7d3", "01b32fb0-81f1-a377-e3fb-ae9458ff01c8", "ea6274cf-27f7-3e38-5073-27334088da18", "6d21990f-b05d-2d05-6849-dc92e1687d40", "0de954cf-d4e4-d739-948a-c343a3be737f", "35a0cf81-fe16-4c69-4d2c-e855352c6639", "28434b3f-c66e-ae46-f2aa-b091c3c1b657", "b636d000-a417-7f4c-c22a-d274946f6c8a", "79c3b1a9-6d7a-10d3-8202-8075c743c3fa", "7fb5e5b8-c69b-06cc-9f95-ae629ad879b5", "c4b2658d-45dc-f47e-b188-c907ed2585fc", "d76a076e-3d33-a86b-e95d-760b4ef2ae39", "86aa6ce1-0be8-1be3-daa5-708cc593e08b", "6f8d31d3-f0b2-7f6c-b9bf-ced7b78f674f", "9a821d7e-ec0c-c114-646e-16cd9bf30a57", "f1822a72-4869-bbff-2609-54e6a8be57ad", "8de4fd9b-9483-db6a-79a4-00d81a998cbc", "268ebe37-c5db-56a9-f8b0-deaf3c2e206e", "17e75158-cf56-c690-ab31-a6b6343c75fb", "b45bb5e0-4e6a-bbbb-8a72-67d130f7d47c", "0eb580e3-3a33-720b-248c-370b46097713", "f1e137a8-fd22-5132-1a59-0d75b3309249", "d9f4a18a-ea11-1567-076c-2a37b4fcc2b8", "e734dc73-de37-84c7-571b-bf24b8dd9740", "e2c4680d-58b2-1fbd-6010-b810a9b42195", "19bfe0bb-92a7-9be8-6bf6-962dae5d6801", "e5394471-1794-fe01-2765-a45a05d552dc", "dd869b92-c731-8106-7e69-ad7301eb78d1", "dd649093-21b2-8567-5867-84bc679e6223", "f760bad3-2919-eb76-9924-5747761fcf19", "82e3187e-5733-fee0-4689-ca7d174185f5", "d2627673-9b8e-10a2-8076-28fa27e38c25", "8b566093-8b75-6e92-653f-df15c641e138", "c2b19eca-8131-7360-375d-d9893336adf5", "118bdf28-c661-5706-e37a-10b6a7579386", "11890cff-749e-e09f-289a-5d18145adec0", "263229a7-cc72-ebc7-dbd1-1adcae8e51d9", "31bd01e4-351f-16a5-acbd-2133c5c4ead8", "43c93ab4-889b-5324-7cdf-a88bba659f90", "03fd62fb-cb0e-08de-256e-831962b92218", "e454f54c-4361-5754-dc25-89fd4f0b8bfd", "feb7698f-a983-5325-4f65-07007bde3607", "57880586-cf05-be62-d25e-fa38fa11113f", "740b98f1-372b-5c15-0e05-10c893b00151", "c4859140-3c00-741b-0283-174c65533959", "f0af0a11-1c0e-f38f-fdba-46bf2a1bcdbd", "aa7cd421-2e3a-6cab-4797-0caa2054a854", "257ae532-fac6-4408-4e76-e3ccf45d4fc5", "936926c6-e0f2-f261-050d-47f552af3546", "2258c6ac-8e17-f127-e127-c82808481eaa", "9137b09b-3c63-a51b-923a-b679d183e326", "d492d4d8-303f-570b-e4ec-dae991c80a8c", "ed4f08c9-463a-5f4e-c5cb-e208260f9e2d", "9afcbc4f-9581-5d99-d34a-5c5633109707", "bef8ceb1-ab30-b798-55e1-9a9eae93f78c", "1eefd37d-10d5-2f5b-f7f8-6ce9405bdcc3", "8c6145f5-0145-09db-a1f9-13c438df5883", "9f1ae54c-d21f-e9df-c557-dbcd0816d167", "57752622-88f6-3302-aa25-b1f1c926820e", "278d61ce-ebe1-57c7-be60-553658791291", "34d93a7b-1a53-bb44-2b0e-8af97750873b", "f99ace4b-604b-d84f-5e71-b843211fc267", "7dd8379d-1bf3-63c5-f924-7577d2af3280", "a950fc0d-8d2f-0c17-acf2-b132208f530d", "b35a9476-0a76-44ad-1b54-af2a72619528", "0b5e8bb8-08ae-302d-c899-f19c3d10c104", "4bc7030e-59da-34ff-8413-8529b2544c4c", "0cfddf74-6922-6f0b-2016-eb78d512b594", "40600f91-9bb6-3e01-ad56-0e5d024b7e73", "2d03c242-a963-7931-95ae-3ec04b8549d0", "9a6a7fcf-7b47-20f6-e35d-1a3bc7a51aa0", "5dbb5443-4162-c521-0d45-168a29de1437"],
  },
  quiz: {
    id: "a3f6d595-fccc-4387-979f-c053eaca7827",
    itemIds: ["77d71974-a45c-4805-a9c0-bed547e4da97", "01274249-8ab1-43c1-ba1e-2a00bc643787", "f46c709e-8843-4b61-8fd3-5b8514bf09db", "dd04320f-e44a-4ebd-b480-691b2eaf160d", "d58f7e65-a4a5-48cd-a5ff-22a9125af415", "dd49a803-7b0d-4ce1-82e0-933404086cb6", "89a0f761-efe7-4906-b374-8057937b19b6", "30b31267-0525-46f5-b638-db57d336cb9d", "3f05c7ae-f0d7-4def-891a-2b379eac8bea", "831fce6a-50be-4e50-b547-701999ccc419", "321a54d0-85b4-4d6b-9b59-6b9fcd53c35c", "d0d1fafe-091a-45f9-98ab-a711b5a22f76", "207b131b-1ff6-487c-a8c3-ebc982c759f1", "c282f41a-3b05-4d18-ab03-7f441c5ddfa2", "464f25a2-592f-42db-a6f7-2ebf99beec3b", "19b717ab-2618-40dc-a273-56c972e6363d", "76eb3239-8391-4e9e-a445-f3eb96ff7b8c", "1023d85e-a0be-4c9b-92f2-2cd368f09e45", "a6b4caa7-6875-4408-98af-01bf5a4c317d", "8a2857f9-24a8-44e1-a5aa-05bc326d761c", "4c4c7282-0dac-4a4e-bb1d-2c37d455a1a8", "b3230a83-4505-40b8-bcc9-06439b60f79d", "1d736596-ac7a-40a4-9012-1fc8c853848d", "bbcd78ca-7c93-4e53-8268-4096e632aa55", "43e53cb0-c203-4a97-9b9f-fbdae0c9cf8f"],
  },
} as const;

export const STARTER_WORLD_ITEM_IDS: Record<StarterWorld, readonly string[]> = {
  flags: [
    "c58f2bcc-c956-586b-99c8-f2ce40c48e14",
    "d039f82e-8338-53bd-b39f-92a9210034c2",
    "fd2b8567-91ce-58b6-a122-fc8f0cf89eb0",
    "6c3ff42f-fd1b-537f-b0b6-ebadb8645043",
    "8e5d6692-4fdf-5899-b30e-61412b42f24f",
    "d79ea5ac-d73f-51ba-bf07-dc40663ef653",
    "4a61330d-1644-5d98-af63-e2549d6dd88d",
    "81504ef0-e453-550e-ac87-bc64b8eeacd2",
    "f7f1a513-0233-5b0b-b347-5bb68197b2be",
  ],
  genai: [
    "f5ce94c5-fd5a-4806-b363-86fa96c0a4c6",
    "94937873-ae1e-40ec-b1d3-492bfd68afc3",
    "57724bac-d46e-46b3-a036-ec6ec520f08a",
    "41a6951c-712a-4e2f-a875-6a39e13a4810",
    "8c6adcb5-a5e2-41e4-9002-40ed2bab01bf",
    "e7e8eb01-8ae0-467a-b5e4-927c6a653c69",
    "d13327a4-7cda-4227-86d2-b94baf19a83d",
    "017a87a1-fd3e-4420-9057-9e74791dae4c",
  ],
  space: [
    "60e42a7f-3c48-46f9-a9e3-3c8fba1b3519",
    "9de65500-00b1-4e88-8263-3f26cef134ec",
    "78f4f1a6-d489-4b4f-88fc-2f88f4fcb846",
    "21b2fd34-a8f6-4d1c-9689-b574a7bd58bd",
    "8b5a2944-aee7-458d-b7af-a5368c28bf21",
    "ab50d87c-eb2a-4953-a34b-f2c6facaa139",
  ],
  animals: [
    "b1c03bb3-fa15-478a-b4ab-fac39548a4bd",
    "373d0b76-e430-4689-b552-f271347a9291",
    "48a317fd-34a2-41e1-9b54-a3fd5f247e69",
    "264b2b45-f072-4ed0-a606-22e59a7bba9f",
    "0f6487a2-26b5-4d5e-b96d-3eb75ac26766",
    "b9aaa60d-33ec-4b02-b313-3720665a01f9",
    "9c536e25-e9e7-4356-b675-52d729469441",
  ],
  food: [
    "0dc8f94e-c2b6-4ae1-a52f-39775d93c030",
    "3bcac323-6e61-4e4a-96ae-2679e569d483",
    "6496ede3-6dd5-4dba-ae69-248cfd9bb462",
    "76b3a580-d154-4af9-8e5c-c2601268befd",
    "7e8b4f84-5964-497f-9d41-db0a523c3fa6",
    "365b5b12-6803-48e9-b907-2b40c1d487f5",
  ],
  time: [
    "fa6c1a27-fd3a-4900-a4c2-506bedeab535",
    "55f5284c-950c-44c5-87ad-e7599be1c06d",
    "cddfef48-46b3-43de-b53e-e0d16123123a",
    "112aaa0c-8594-4f6d-914e-ec4241632386",
    "11ef4af5-6596-4329-861f-f6361c82309a",
  ],
  body: [
    "a6f37f13-d664-4188-8916-88aab37e6624",
    "7fb1fa16-cc89-4fdc-bf11-d61ddda1baa2",
    "077de0f6-c191-4832-9732-bc53644405f6",
    "1c48ea8a-2ef3-4b88-ba4d-3d8597a83ab0",
    "90e317aa-75e6-4277-8968-8aab2b229c5f",
  ],
  places: [
    "eed9eceb-f658-49eb-a533-d7e80a2833db",
    "ba4208c8-67e4-4ab2-8645-2ce3d036372b",
    "be088cf1-2e0f-4d04-8b8f-65f2f714e549",
    "c1279928-f7df-4dc8-a356-6e6260b0b7ef",
    "779bcd24-b965-45d1-b977-9e10af5bdaa9",
    "5985e875-e11b-45de-89c1-3b90e21e3251",
  ],
};

/** Question stem by item ID for every non-flag starter item. Flags share one stem by design and are not checked. */
export const STARTER_QUESTION_STEM_BY_ID: Readonly<Record<string, string>> = {
  "eed9eceb-f658-49eb-a533-d7e80a2833db": "The world's smallest country sits entirely inside which city?",
  "ba4208c8-67e4-4ab2-8645-2ce3d036372b": "Which tiny coastal country is the most densely populated in the world?",
  "be088cf1-2e0f-4d04-8b8f-65f2f714e549": "Which tiny Pacific country has no official capital city?",
  "c1279928-f7df-4dc8-a356-6e6260b0b7ef": "Which tiny Alpine country is one of only two doubly landlocked nations?",
  "779bcd24-b965-45d1-b977-9e10af5bdaa9": "Which microstate inside Italy says it is the world's oldest republic?",
  "5985e875-e11b-45de-89c1-3b90e21e3251": "Which Indian Ocean country is the lowest-lying on Earth?",
  "fa6c1a27-fd3a-4900-a4c2-506bedeab535": "Cleopatra lived closer in time to which of these events?",
  "55f5284c-950c-44c5-87ad-e7599be1c06d": "For about how long was the Great Pyramid the tallest building on Earth?",
  "cddfef48-46b3-43de-b53e-e0d16123123a": "Who mostly built the Great Pyramid?",
  "112aaa0c-8594-4f6d-914e-ec4241632386": "Tutankhamun became pharaoh at about what age?",
  "11ef4af5-6596-4329-861f-f6361c82309a": "Our 365-day year goes back to a calendar used in which ancient land?",
  "a6f37f13-d664-4188-8916-88aab37e6624": "About how many times does your heart beat in one day?",
  "7fb1fa16-cc89-4fdc-bf11-d61ddda1baa2": "What color is the blood inside your veins?",
  "077de0f6-c191-4832-9732-bc53644405f6": "About how much blood does an adult body hold?",
  "1c48ea8a-2ef3-4b88-ba4d-3d8597a83ab0": "How long does a red blood cell live?",
  "90e317aa-75e6-4277-8968-8aab2b229c5f": "Which blood type is called the universal red-cell donor?",
  "60e42a7f-3c48-46f9-a9e3-3c8fba1b3519": "Which planet has the largest mass in the solar system?",
  "9de65500-00b1-4e88-8263-3f26cef134ec": "What is Pluto classified as today (common category)?",
  "78f4f1a6-d489-4b4f-88fc-2f88f4fcb846": "What color do sunsets usually look on Mars?",
  "21b2fd34-a8f6-4d1c-9689-b574a7bd58bd": "Which planet is less dense than water, so it would float in a giant bathtub?",
  "8b5a2944-aee7-458d-b7af-a5368c28bf21": "Olympus Mons, the largest volcano in the solar system, is found on which planet?",
  "f5ce94c5-fd5a-4806-b363-86fa96c0a4c6": "What does LLM stand for in AI?",
  "94937873-ae1e-40ec-b1d3-492bfd68afc3": "What does the T in GPT stand for?",
  "57724bac-d46e-46b3-a036-ec6ec520f08a": "An AI model is described as \"7B\". What does it have 7 billion of?",
  "41a6951c-712a-4e2f-a875-6a39e13a4810": "When a chatbot confidently states something false as if it were fact, what is this called?",
  "8c6adcb5-a5e2-41e4-9002-40ed2bab01bf": "Which company launched ChatGPT in November 2022?",
  "e7e8eb01-8ae0-467a-b5e4-927c6a653c69": "ChatGPT reads and writes text in small chunks called what?",
  "d13327a4-7cda-4227-86d2-b94baf19a83d": "How much text an AI model can consider at once is called its what?",
  "017a87a1-fd3e-4420-9057-9e74791dae4c": "Turning an AI's temperature setting up makes its answers more what?",
  "b1c03bb3-fa15-478a-b4ab-fac39548a4bd": "What body parts can an axolotl famously regrow?",
  "373d0b76-e430-4689-b552-f271347a9291": "What does a platypus do that most mammals don't?",
  "48a317fd-34a2-41e1-9b54-a3fd5f247e69": "Mantis shrimp are famous for having an extremely powerful what?",
  "264b2b45-f072-4ed0-a606-22e59a7bba9f": "What nickname is commonly used for a tardigrade?",
  "0f6487a2-26b5-4d5e-b96d-3eb75ac26766": "Which mammal is covered in scales?",
  "0dc8f94e-c2b6-4ae1-a52f-39775d93c030": "Botanically, a banana is a kind of what?",
  "3bcac323-6e61-4e4a-96ae-2679e569d483": "Botanically, a peanut is a kind of what?",
  "6496ede3-6dd5-4dba-ae69-248cfd9bb462": "Which spice is usually the most expensive by weight?",
  "76b3a580-d154-4af9-8e5c-c2601268befd": "Chocolate is made from the seeds of which tree?",
  "7e8b4f84-5964-497f-9d41-db0a523c3fa6": "An almond is the seed of a fruit related to which fruit?",
  "b9aaa60d-33ec-4b02-b313-3720665a01f9": "Which animal's fingerprints are so like ours they could fool detectives?",
  "ab50d87c-eb2a-4953-a34b-f2c6facaa139": "Which planet takes longer to spin once than to orbit the Sun?",
  "9c536e25-e9e7-4356-b675-52d729469441": "What is Scotland's national animal?",
  "365b5b12-6803-48e9-b907-2b40c1d487f5": "Which of these keeps for years in a sealed jar without going bad?",
};

export const FIXED_GUIDE_QUESTION_IDS: Record<string, readonly string[]> = {
  "item-detail": [STARTER_WORLD_ITEM_IDS.places[0]],
  "item-rating-five-stars": [STARTER_WORLD_ITEM_IDS.places[1]],
  "item-comment-added": [STARTER_WORLD_ITEM_IDS.places[2]],
  "collection-detail": GUIDE_COLLECTIONS.detail.itemIds,
  "collection-detail-flashcards": GUIDE_COLLECTIONS.flashcards.itemIds,
  "collection-detail-quiz": GUIDE_COLLECTIONS.quiz.itemIds,
};
