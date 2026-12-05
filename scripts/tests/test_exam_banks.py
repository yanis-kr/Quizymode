"""Checks for the exam question banks (#937 onwards).

Added items are identified by the itemIds in the per-slice review files
(data/seed-source/_registry/quality/review-<issue>.json), never by file position. A later slice
raises ``min_items`` and adds a ``SLICES`` entry; a new exam adds an ``EXAMS`` entry.

The independent reviewer fills ``reviewerAnswer``, ``explanationCheck`` and ``resolution`` in each
row after authoring (see ``reviewerFields`` in the review file).
"""
from __future__ import annotations

import json
import re
import sys
import unittest
from collections import Counter
from datetime import date
from pathlib import Path
from urllib.parse import urlparse

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))
sys.path.insert(0, str(SCRIPTS / "content_quality"))

from lint_seed_source import near_duplicates, norm  # noqa: E402
from quality_lib import QUALITY_ROOT, content_hash, ledger_path, read_rows  # noqa: E402
from seed_source_common import SOURCE_ITEMS_ROOT, SourceItem, load_source_items  # noqa: E402

MAX_ITEMS_PER_FILE = 100
QUESTION_TYPES = ("scenario", "definition")
MIN_SCENARIO_SHARE = 0.6
BANNED_OPTION = re.compile(r"\b(all|none|both|neither) of (the )?(above|these)\b", re.IGNORECASE)
SENTENCE_BREAK = re.compile(
    r"(?<!\be\.g\.)(?<!\bi\.e\.)(?<=[.!?])[\"')]*\s+(?=[\"'(]*[A-Z0-9])",
    re.IGNORECASE,
)

# original_ids: the items present before the exam's first slice, in file order.
EXAMS: dict[str, dict[str, object]] = {
    "ibm-ai-fundamentals": {
        "file_stem": "exams.ibm.ai-fundamentals",
        "min_items": 50,
        "whole_set": True,
        "weights": {"ai-basics": 14, "nlp-vision-chatbots": 20, "ml-fundamentals": 30, "model-lifecycle": 14, "ai-ethics": 16, "ai-applications-careers": 6},
        "hosts": ("developers.google.com", "learn.microsoft.com", "docs.aws.amazon.com"),
        "original_ids": [],
    },
    "genai-fundamentals": {
        "file_stem": "exams.gcp.genai-fundamentals",
        "min_items": 50,
        "whole_set": True,
        "weights": {"genai-fundamentals": 30, "llm-basics": 30, "responsible-ai": 30, "google-ai-tools": 10},
        "hosts": ("docs.cloud.google.com", "developers.google.com", "ai.google.dev", "aistudio.google.com"),
        "original_ids": [],
    },
    "ai-foundations": {
        "file_stem": "exams.openai.ai-foundations",
        "min_items": 50,
        "whole_set": True,
        "weights": {
            "llm-basics": 20,
            "prompt-engineering": 24,
            "prompt-context": 16,
            "output-evaluation": 20,
            "responsible-ai": 20,
        },
        "hosts": ("help.openai.com", "academy.openai.com"),
        "original_ids": [],
    },
    "ai-fluency": {
        "file_stem": "exams.anthropic.ai-fluency",
        "min_items": 50,
        "whole_set": True,
        "weights": {
            "delegation": 18,
            "description": 18,
            "discernment": 18,
            "diligence": 18,
            "genai-fundamentals": 16,
            "ai-interaction-modes": 12,
        },
        "hosts": ("academy.claude.com", "platform.claude.com", "docs.cloud.google.com", "learn.microsoft.com"),
        "original_ids": [],
    },
    "aif-c01": {
        "file_stem": "exams.aws.aif-c01",
        "min_items": 130,
        # Every item, originals included, meets the whole-set rules from this slice on (#938).
        "whole_set": True,
        "weights": {
            "ml-fundamentals": 20,
            "genai-fundamentals": 24,
            "foundation-models": 28,
            "responsible-ai": 14,
            "ai-security": 14,
        },
        "hosts": ("docs.aws.amazon.com", "aws.amazon.com"),
        "original_ids": """
            5efe3bb9-c19d-43e9-a6f2-db4379153b90 df28866d-89ff-49e8-911a-253e3727c2c0
            396d7719-2322-4dd6-9679-dc3a36cbcd08 94e9de36-3e45-4a58-97fb-3a0ee1c037fe
            a413b5db-c1f8-46c4-a5ea-5c1cb48a6a69 a4619a79-23a1-4d22-81c9-0dbbd41aad81
            ad5c9031-96bc-4d19-98ca-36a75685d190 7b2af294-345f-4a88-bc6c-242bd87f4a10
            81d8642a-a2f6-4092-8621-fede3d0d2a58 eccf0efc-142d-4323-8488-6f9537596447
            22b69b39-2e97-42ab-adfa-26b0e5fb055a 49ba5585-1e28-4065-b6f6-cd28261970df
            4dc8c5b4-e3ed-4e4a-9fe4-ec547093a18a de33d73f-40ad-42b8-a45f-47651c7eb932
            acf44cab-d23e-4ce2-8076-1f2f0ed7488f f9e86ce1-5479-4069-b6e9-3d9c3da9dc04
            49fbf4ad-d142-486f-8086-4960a6d1e787 5678adee-fbd3-4ac0-84e8-9d0329a025be
            920eec57-bebb-4daf-9a9c-7f3ab20c1808 4a7f702a-eda7-4d91-bf19-6a5c60c178f4
            cc956e57-1215-4279-bb2b-acde555b77d7 f3e6d89c-26bd-4a66-b217-51c501bd4cf0
            906e3d4d-2313-4af3-8a9a-5e4910ece081 518c7e32-79fc-470a-9de5-000d1487855d
            8b8e42ae-a676-4f5e-8db6-9b7d3c1dc405 85a55843-083e-4f17-9aab-f2ff15b8495b
            b552af71-e58a-465d-909b-6f645372aaa8 36b3e354-d7c0-4a2f-8fa8-1f5d76302684
            91cd278c-9567-49b1-9ca2-1614717bc6ae 95da3eed-3f2c-4d5e-8ffc-a44c46a5d09d
            dae0764b-9744-4b6d-8d84-0012e6c423f1 06728a40-8447-4af8-8f74-cd2ddd0c650e
            453a6f50-035e-42be-9d58-44fc2dec0a7b d07e4acf-e74c-47b6-8677-e3af796a11d6
            7b9eeab4-ac4d-4389-9d99-7e6796e0edef b848daf5-a127-45f8-a383-b18162f1e760
            ccf05644-3bf2-4462-b852-48249fc6a746 d23e6a9f-70bb-430e-98f2-8078c4a3de06
            4d963382-d457-4f1a-927f-ff0074feac1c 0a2df676-7395-41c1-982b-b49398e6f2b0
            f30c3c31-a438-440e-bd66-9133255ec057 5375b653-2b63-4bfe-ae89-6097c2961c20
            c87330b6-3336-4677-a9ab-d173b1a3befc 3a6d67e2-31d5-4169-9a17-d0ad7911f7a2
            fe27e56b-84fb-4a7d-9c39-ccb576b3c01b 3dbcd99b-c0fe-4b61-81e7-c05cb2e0c833
            3e54881e-578f-42f3-84fd-cb42c52787bf 672bf56a-1c09-4467-bf28-2add77a2a28e
            e31dde5a-de2f-48f5-9035-16d1d6d2c126 0a275639-b2ae-4949-bd11-5ad516fa9760
        """.split(),
    },
    "ccar-f": {
        "file_stem": "exams.anthropic.ccar-f",
        "min_items": 120,
        # Whole-set rules apply from slice 4 on (#940).
        "whole_set": True,
        "weights": {
            "agentic-architecture": 27,
            "claude-code-config": 20,
            "prompt-engineering": 20,
            "tool-design-mcp": 18,
            "context-management": 15,
        },
        "hosts": (
            "platform.claude.com",
            "code.claude.com",
            "www.anthropic.com",
            "docs.anthropic.com",
            "modelcontextprotocol.io",
        ),
        "original_ids": """
            efb833fe-65e6-41c2-b3ed-ec55f8907a61 b56c258b-6fba-4770-99f9-12965d2de373
            42860673-d893-4532-92da-2268e087d0c4 85dc4ab8-9f1a-4cb0-ba04-f46e8942e804
            9fa75b5c-c384-4b9d-aad5-0affbd7b2e01 f0d9f451-2cb5-4690-9c99-73a7ee53b9d0
            85e91d07-86da-4326-ae72-4b50b2e83d0b a4a2b5d1-aa66-4f5e-b6f7-86deeffd1f04
            081341c3-9244-440e-bc34-2fd7a14d6106 0cda1c55-5fd3-4c22-9e69-98acdcc9b447
            efc0a631-d9cc-482f-a3e5-63eec76f4d3e 6979481f-526d-4f44-a022-3a247142c8f2
            3f33be5f-cff8-47f4-b905-d41d61abb789 be81edea-fbad-4ea7-a79b-48b17cba3e4d
            2b2255bc-78e0-4cd5-ad92-bcd53ccf99bd 3814d9b6-67e9-421a-b317-5184b6fb04ed
            72cd8667-ccc4-475e-8111-36aacafd35aa e2040fc2-687a-4155-b45c-a0417bc7d75e
            63351a67-0bf2-4a0f-870d-f028cb66120b 1e43b4aa-5c4c-4f17-a406-69a99364c017
            b74419c7-5a43-4379-b1fa-1faac9e9df71 85e4e76c-1010-4ce7-b7bc-17776cc05e8e
            86921a97-48bf-4374-bc9b-4adbef7e1257 850b469f-6adc-40ac-b0a1-fa83a55b0c08
            b6013900-0c29-419f-9edf-521bccd3e49e 51199392-7254-412a-a096-dc8213ec9fe6
            c19b3f90-705c-4e7e-9222-8b2c04f4f21c 14b9f38e-2fd4-4a6c-a98e-1d1fe1a030c1
            389c71ad-b691-4862-a57b-43cbd0a5b73c c9a8cff3-64b9-4ad4-b337-05199094d85f
            2a602922-9a52-4405-b459-246e5e6cd3fc a73fa09f-aed5-45c3-8e9a-f4c597b0e454
            bf175c7b-0050-4245-a683-6bcb2db8eaec 713fa656-e3bb-4cbb-a027-c6b0b321d7c2
            9dfcc04b-f254-416a-a11b-c03cc5f0621e d605bdd7-e55c-42c0-b499-113943b2e52b
            8de5218f-4297-4c01-a623-5aa20d8c6a3f 008b908c-397e-49e0-ac00-3c175a7868fd
            0757dbaa-8794-4897-aacd-c185a945e081 faf3acbc-6b8b-4600-94ed-d5c33d9e5827
            ca28dbbb-70be-431d-ab4e-d6c930b0a475 07d2194b-e149-46bf-ba5b-fb54a21a7121
            ef7499f9-e81a-4af0-b5f9-a837c3e8b227 0d376067-dc78-4826-9c14-2b3698d555bf
            5ad94f1f-f7f9-4d06-9901-64e874e889ab d2177db3-e465-477b-b80c-7dc98720c9c4
            6d682a18-0057-48e0-b5ba-27b4d1b6cbf6 8497de7d-8a11-4f01-a794-d9b1540b993a
            362a5f15-8262-494d-95c9-c988a7838f1d 1cc62f9d-dd0f-4166-a62e-dbcfb2c3ee93
        """.split(),
    },
}

# One entry per slice, in issue order. domain_targets: expected added items per domain, within tolerance.
SLICES: tuple[dict[str, object], ...] = (
    {
        "issue": 989,
        "exam": "ibm-ai-fundamentals",
        "added": 50,
        "domain_targets": {"ai-basics": 7, "nlp-vision-chatbots": 10, "ml-fundamentals": 15, "model-lifecycle": 7, "ai-ethics": 8, "ai-applications-careers": 3},
        "tolerance": 0,
    },
    {
        "issue": 988,
        "exam": "genai-fundamentals",
        "added": 50,
        "domain_targets": {"genai-fundamentals": 15, "llm-basics": 15, "responsible-ai": 15, "google-ai-tools": 5},
        "tolerance": 0,
    },
    {
        "issue": 987,
        "exam": "ai-foundations",
        "added": 50,
        "domain_targets": {
            "llm-basics": 10,
            "prompt-engineering": 12,
            "prompt-context": 8,
            "output-evaluation": 10,
            "responsible-ai": 10,
        },
        "tolerance": 0,
    },
    {
        "issue": 986,
        "exam": "ai-fluency",
        "added": 50,
        "domain_targets": {
            "delegation": 9,
            "description": 9,
            "discernment": 9,
            "diligence": 9,
            "genai-fundamentals": 8,
            "ai-interaction-modes": 6,
        },
        "tolerance": 0,
    },
    {
        "issue": 937,
        "exam": "aif-c01",
        "added": 40,
        "domain_targets": {
            "ml-fundamentals": 8,
            "genai-fundamentals": 10,
            "foundation-models": 11,
            "responsible-ai": 6,
            "ai-security": 5,
        },
        "tolerance": 2,
    },
    {
        "issue": 938,
        "exam": "aif-c01",
        "added": 40,
        "domain_targets": {
            "ml-fundamentals": 2,
            "genai-fundamentals": 10,
            "foundation-models": 15,
            "responsible-ai": 6,
            "ai-security": 7,
        },
        "tolerance": 2,
    },
    {
        "issue": 939,
        "exam": "ccar-f",
        "added": 35,
        "domain_targets": {
            "agentic-architecture": 9,
            "claude-code-config": 7,
            "prompt-engineering": 7,
            "tool-design-mcp": 6,
            "context-management": 6,
        },
        "tolerance": 2,
    },
    {
        "issue": 940,
        "exam": "ccar-f",
        "added": 35,
        "domain_targets": {
            "agentic-architecture": 10,
            "claude-code-config": 7,
            "prompt-engineering": 7,
            "tool-design-mcp": 6,
            "context-management": 5,
        },
        "tolerance": 2,
    },
)

MAX_SHARE_DRIFT = 5  # percentage points between a domain's share of a whole set and its guide weight
FROZEN_FIELDS = ("question", "correctAnswer", "incorrectAnswers")

# Question, correct answer and incorrect answers of the original items at source commit d64e4a70.
# A change is allowed only when the item's latest review row records the error and its source.
FROZEN_ORIGINALS: dict[str, dict[str, tuple[str, str, tuple[str, ...]]]] = {
    "aif-c01": {
        "5efe3bb9-c19d-43e9-a6f2-db4379153b90": (
            "Which AWS service is the platform for building generative AI applications and agents at production scale?",
            "Amazon Bedrock",
            ("Amazon Rekognition", "Amazon Polly", "Amazon SQS"),
        ),
        "df28866d-89ff-49e8-911a-253e3727c2c0": (
            "Which AWS service gives access to foundation models from leading AI companies?",
            "Amazon Bedrock",
            ("Amazon Textract", "Amazon Transcribe", "Amazon Translate"),
        ),
        "396d7719-2322-4dd6-9679-dc3a36cbcd08": (
            "Which AWS service analyzes images and videos with machine learning?",
            "Amazon Rekognition",
            ("Amazon Comprehend", "Amazon Polly", "Amazon Route 53"),
        ),
        "94e9de36-3e45-4a58-97fb-3a0ee1c037fe": (
            "Which AWS service extracts text and structured data from documents?",
            "Amazon Textract",
            ("Amazon Translate", "Amazon Lex", "Amazon CloudWatch"),
        ),
        "a413b5db-c1f8-46c4-a5ea-5c1cb48a6a69": (
            "Which AWS service derives insights from text in documents, emails, and reviews?",
            "Amazon Comprehend",
            ("Amazon Rekognition", "Amazon Polly", "AWS Lambda"),
        ),
        "a4619a79-23a1-4d22-81c9-0dbbd41aad81": (
            "Which AWS service automatically converts speech to text?",
            "Amazon Transcribe",
            ("Amazon Translate", "Amazon Textract", "Amazon EventBridge"),
        ),
        "ad5c9031-96bc-4d19-98ca-36a75685d190": (
            "Which AWS service provides neural machine translation?",
            "Amazon Translate",
            ("Amazon Textract", "Amazon Rekognition", "Amazon S3"),
        ),
        "7b2af294-345f-4a88-bc6c-242bd87f4a10": (
            "Which AWS service turns text into natural-sounding speech?",
            "Amazon Polly",
            ("Amazon Comprehend", "AWS CloudTrail", "Amazon SQS"),
        ),
        "81d8642a-a2f6-4092-8621-fede3d0d2a58": (
            "Which AWS service adds AI-powered chatbots to applications?",
            "Amazon Lex",
            ("Amazon Aurora", "Amazon EFS", "AWS Backup"),
        ),
        "eccf0efc-142d-4323-8488-6f9537596447": (
            "Which AWS service delivers personalized recommendations in real time?",
            "Amazon Personalize",
            ("Amazon Route 53", "AWS CloudFormation", "Amazon EBS"),
        ),
        "22b69b39-2e97-42ab-adfa-26b0e5fb055a": (
            "Which AWS service builds, trains, and deploys AI models with fully managed infrastructure?",
            "Amazon SageMaker AI",
            ("Amazon CloudFront", "AWS WAF", "Amazon SNS"),
        ),
        "49ba5585-1e28-4065-b6f6-cd28261970df": (
            "Which Amazon Bedrock feature helps block harmful content in generative AI applications?",
            "Bedrock Guardrails",
            ("AWS Auto Scaling", "Amazon Route 53 health checks", "Amazon EBS snapshots"),
        ),
        "4dc8c5b4-e3ed-4e4a-9fe4-ec547093a18a": (
            "A team has past house sales with final prices and wants to predict prices for new listings. Which learning approach fits?",
            "Supervised learning",
            ("Unsupervised learning", "Reinforcement learning", "Dimensionality reduction"),
        ),
        "de33d73f-40ad-42b8-a45f-47651c7eb932": (
            "A model scores very well on training data but poorly on new test data. What is the most likely problem?",
            "Overfitting",
            ("Underfitting", "Class imbalance", "Low learning rate"),
        ),
        "acf44cab-d23e-4ce2-8076-1f2f0ed7488f": (
            "Which technique halts training before a model starts learning noise in the data?",
            "Early stopping",
            ("Data augmentation", "Feature scaling", "Batch inference"),
        ),
        "f9e86ce1-5479-4069-b6e9-3d9c3da9dc04": (
            "In reinforcement learning, what is the positive, negative, or zero value an agent receives after an action?",
            "Reward",
            ("Label", "Embedding", "Hyperparameter"),
        ),
        "49fbf4ad-d142-486f-8086-4960a6d1e787": (
            "Requests have payloads up to 1 GB and take up to an hour, with near real-time needs. Which SageMaker AI inference option fits?",
            "Asynchronous inference",
            ("Real-time inference", "Serverless Inference", "SageMaker Neo"),
        ),
        "5678adee-fbd3-4ac0-84e8-9d0329a025be": (
            "A model gets bursts of traffic with idle periods in between and can tolerate cold starts. Which SageMaker AI inference option fits best?",
            "Serverless Inference",
            ("Real-time inference", "Asynchronous inference", "Provisioned Throughput"),
        ),
        "920eec57-bebb-4daf-9a9c-7f3ab20c1808": (
            "A business analyst wants to predict customer churn from their own data without writing code. Which tool fits?",
            "Amazon SageMaker Canvas",
            ("Amazon SageMaker Clarify", "Amazon Augmented AI", "Amazon SageMaker Model Monitor"),
        ),
        "4a7f702a-eda7-4d91-bf19-6a5c60c178f4": (
            "You want more predictable, less creative model output. How should you change temperature?",
            "Lower it",
            ("Raise it", "Set it equal to Top K", "Remove the stop sequence"),
        ),
        "cc956e57-1215-4279-bb2b-acde555b77d7": (
            "What does setting Top K to 50 do during text generation?",
            "Samples from the 50 likeliest tokens",
            ("Caps the response at 50 tokens", "Keeps the top 50% of probability", "Stops after 50 sentences"),
        ),
        "f3e6d89c-26bd-4a66-b217-51c501bd4cf0": (
            "Foundation models are typically pretrained on what kind of data?",
            "Broad, mostly unlabeled data",
            ("Small hand-labeled datasets", "Only structured tabular data", "Rewards from a game environment"),
        ),
        "906e3d4d-2313-4af3-8a9a-5e4910ece081": (
            "Why can transformer models train much faster on GPUs than older recurrent networks?",
            "They process whole sequences in parallel",
            ("They have far fewer parameters", "They skip tokenization", "They read one word at a time"),
        ),
        "518c7e32-79fc-470a-9de5-000d1487855d": (
            "In machine learning, what are embeddings?",
            "Numerical vectors representing objects",
            ("Compressed copies of model weights", "Labels added by human annotators", "Rules that block harmful output"),
        ),
        "8b8e42ae-a676-4f5e-8db6-9b7d3c1dc405": (
            "Which generative model type creates data by making controlled random changes to a sample and then reversing them?",
            "Diffusion model",
            ("Generative adversarial network", "Variational autoencoder", "Decision tree"),
        ),
        "85a55843-083e-4f17-9aab-f2ff15b8495b": (
            "You customized a foundation model in Amazon Bedrock. What must you purchase before you can use it?",
            "Provisioned Throughput",
            ("A batch inference job", "A Guardrails version", "Reserved EC2 Instances"),
        ),
        "b552af71-e58a-465d-909b-6f645372aaa8": (
            "Which commitment terms can you choose for Amazon Bedrock Provisioned Throughput?",
            "None, 1 month, or 6 months",
            ("1 year or 3 years", "Hourly, daily, or weekly", "Only 12 months"),
        ),
        "36b3e354-d7c0-4a2f-8fa8-1f5d76302684": (
            "You need to run thousands of prompts overnight, read from and written to Amazon S3. Which Bedrock option fits?",
            "Batch inference",
            ("Provisioned Throughput", "Response streaming", "Model invocation logging"),
        ),
        "91cd278c-9567-49b1-9ca2-1614717bc6ae": (
            "A chatbot must answer from company documents that change weekly, without retraining the model. Which approach fits?",
            "Retrieval Augmented Generation",
            ("Continued pretraining", "Supervised fine-tuning", "Model distillation"),
        ),
        "95da3eed-3f2c-4d5e-8ffc-a44c46a5d09d": (
            "In a typical RAG pipeline, where are document embeddings stored so relevant content can be retrieved?",
            "A vector database",
            ("The model's weights", "The prompt template", "A guardrail policy"),
        ),
        "dae0764b-9744-4b6d-8d84-0012e6c423f1": (
            "What lets users of an Amazon Bedrock knowledge base check which document an answer came from?",
            "Citations in the response",
            ("Stop sequences", "Provisioned Throughput", "Word filters"),
        ),
        "06728a40-8447-4af8-8f74-cd2ddd0c650e": (
            "In Amazon Bedrock Agents, which component defines the actions the agent can perform, such as calling company APIs?",
            "Action group",
            ("Knowledge base", "Guardrail", "Inference profile"),
        ),
        "453a6f50-035e-42be-9d58-44fc2dec0a7b": (
            "Which Bedrock customization method trains a model on labeled input-output examples?",
            "Supervised fine-tuning",
            ("Few-shot prompting", "Reinforcement fine-tuning", "Retrieval Augmented Generation"),
        ),
        "d07e4acf-e74c-47b6-8677-e3af796a11d6": (
            "Which customization method transfers knowledge from a large teacher model to a smaller, cheaper student model?",
            "Distillation",
            ("Supervised fine-tuning", "Continued pretraining", "Prompt chaining"),
        ),
        "7b9eeab4-ac4d-4389-9d99-7e6796e0edef": (
            "Which Bedrock customization method uses reward functions to score responses instead of labeled pairs?",
            "Reinforcement fine-tuning",
            ("Supervised fine-tuning", "Distillation", "Few-shot prompting"),
        ),
        "b848daf5-a127-45f8-a383-b18162f1e760": (
            "A prompt shows two headlines with their sentiment labels, then asks for the label of a third. What technique is this?",
            "Few-shot prompting",
            ("Zero-shot prompting", "Fine-tuning", "Prompt injection"),
        ),
        "ccf05644-3bf2-4462-b852-48249fc6a746": (
            "Which Bedrock evaluation type uses a second LLM to score each response and explain the score?",
            "LLM-as-a-judge evaluation",
            ("Human worker evaluation", "Built-in dataset evaluation", "Contextual grounding check"),
        ),
        "d23e6a9f-70bb-430e-98f2-8078c4a3de06": (
            "In Bedrock automatic evaluation, which metric measures accuracy for text summarization?",
            "BERTScore",
            ("NLP-F1", "Word error rate", "Real world knowledge score"),
        ),
        "4d963382-d457-4f1a-927f-ff0074feac1c": (
            "Which SageMaker AI feature offers pretrained open-source models you can fine-tune and deploy from Studio?",
            "SageMaker JumpStart",
            ("SageMaker Canvas", "SageMaker Model Cards", "SageMaker Clarify"),
        ),
        "0a2df676-7395-41c1-982b-b49398e6f2b0": (
            "A banking chatbot must refuse questions seeking investment advice. Which Bedrock Guardrails policy fits best?",
            "Denied topics",
            ("Word filters", "Contextual grounding checks", "Sensitive information filters"),
        ),
        "f30c3c31-a438-440e-bd66-9133255ec057": (
            "Which Bedrock Guardrails check flags RAG answers that are not supported by the retrieved source?",
            "Contextual grounding check",
            ("Content filter", "Denied topic", "Word filter"),
        ),
        "5375b653-2b63-4bfe-ae89-6097c2961c20": (
            "Which SageMaker AI capability detects bias in training data and explains predictions using feature attributions?",
            "SageMaker Clarify",
            ("SageMaker Canvas", "SageMaker JumpStart", "Amazon Augmented AI"),
        ),
        "c87330b6-3336-4677-a9ab-d173b1a3befc": (
            "Which AWS service sends low-confidence ML predictions to people for review?",
            "Amazon Augmented AI",
            ("SageMaker Clarify", "Amazon Comprehend", "SageMaker Model Monitor"),
        ),
        "3a6d67e2-31d5-4169-9a17-d0ad7911f7a2": (
            "Which responsible AI dimension means producing correct outputs even with unexpected or adversarial inputs?",
            "Veracity and robustness",
            ("Controllability", "Transparency", "Fairness"),
        ),
        "fe27e56b-84fb-4a7d-9c39-ccb576b3c01b": (
            "Can foundation model providers on Amazon Bedrock see customers' prompts and completions?",
            "No, they have no access",
            ("Yes, for model training", "Only for open-weight models", "Only if logging is enabled"),
        ),
        "3dbcd99b-c0fe-4b61-81e7-c05cb2e0c833": (
            "How can an application in a VPC reach Amazon Bedrock without traffic going over the internet?",
            "An interface VPC endpoint",
            ("An internet gateway", "A NAT gateway", "A public subnet route"),
        ),
        "3e54881e-578f-42f3-84fd-cb42c52787bf": (
            "Which destinations does Amazon Bedrock model invocation logging support?",
            "CloudWatch Logs and Amazon S3",
            ("Amazon SQS and Amazon SNS", "AWS Config and Security Hub", "Kinesis and DynamoDB"),
        ),
        "672bf56a-1c09-4467-bf28-2add77a2a28e": (
            "An auditor asks for AWS SOC and ISO compliance reports. Where can you download them on demand?",
            "AWS Artifact",
            ("AWS Config", "Amazon Inspector", "AWS Trusted Advisor"),
        ),
        "e31dde5a-de2f-48f5-9035-16d1d6d2c126": (
            "Under the AWS shared responsibility model, who manages encryption options for data an AI app stores in AWS?",
            "The customer",
            ("AWS", "The model provider", "AWS and the model provider jointly"),
        ),
        "0a275639-b2ae-4949-bd11-5ad516fa9760": (
            "Which SageMaker AI feature records a model's intended uses and risk rating in one place for audits?",
            "SageMaker Model Cards",
            ("SageMaker JumpStart", "SageMaker Canvas", "Amazon Augmented AI"),
        ),
    },
    "ccar-f": {
        "efb833fe-65e6-41c2-b3ed-ec55f8907a61": (
            "A system runs LLM calls through predefined code paths instead of letting the model direct its own steps. What is it called?",
            "A workflow",
            ("An autonomous agent", "An augmented LLM", "An agent team"),
        ),
        "b56c258b-6fba-4770-99f9-12965d2de373": (
            "Which pattern fits a coding change whose subtasks can't be known until the input is seen?",
            "Orchestrator-workers",
            ("Prompt chaining", "Routing", "Parallelization by sectioning"),
        ),
        "42860673-d893-4532-92da-2268e087d0c4": (
            "A team runs the same security-review prompt several times and compares the results for confidence. Which pattern is this?",
            "Parallelization by voting",
            ("Prompt chaining", "Evaluator-optimizer", "Routing"),
        ),
        "85dc4ab8-9f1a-4cb0-ba04-f46e8942e804": (
            "When is the evaluator-optimizer pattern the best fit?",
            "When clear criteria exist and refinement measurably helps",
            ("When subtasks must be discovered at runtime", "When inputs fall into distinct categories", "When independent subtasks can run at once"),
        ),
        "9fa75b5c-c384-4b9d-aad5-0affbd7b2e01": (
            "An agent kept making mistakes with relative file paths. Which tool change fixed the problem?",
            "Requiring absolute file paths",
            ("Adding a path-checking subagent", "Raising the tool's timeout", "Listing path rules in the system prompt"),
        ),
        "f0d9f451-2cb5-4690-9c99-73a7ee53b9d0": (
            "What is the recommended starting point before adopting an agent framework?",
            "Calling LLM APIs directly",
            ("Choosing the framework with most integrations", "Building a multi-agent system first", "Fine-tuning a model for the task"),
        ),
        "85e91d07-86da-4326-ae72-4b50b2e83d0b": (
            "Compared with chat, roughly how many times more tokens did multi-agent research runs use?",
            "About 15 times",
            ("About 2 times", "About 4 times", "About 50 times"),
        ),
        "a4a2b5d1-aa66-4f5e-b6f7-86deeffd1f04": (
            "A lead agent gave subagents vague one-line tasks and they duplicated work. What should each delegation include?",
            "Objective, output format, tools, boundaries",
            ("A topic, a deadline and a model name", "The lead agent's full transcript so far", "A token budget and a retry count limit"),
        ),
        "081341c3-9244-440e-bc34-2fd7a14d6106": (
            "Why did a long-running lead research agent save its plan to external memory?",
            "Context past 200,000 tokens gets truncated",
            ("Subagents bill memory reads at a lower rate", "Human reviewers must approve every plan", "Plans cannot be stored in the system prompt"),
        ),
        "0cda1c55-5fd3-4c22-9e69-98acdcc9b447": (
            "What does each Claude Code subagent run in?",
            "Its own context window",
            ("The main conversation's context", "A context shared by all subagents", "The parent's context in read-only mode"),
        ),
        "efc0a631-d9cc-482f-a3e5-63eec76f4d3e": (
            "You want Claude Code's built-in tools, agent loop and context management inside your own Python app. What do you use?",
            "The Claude Agent SDK",
            ("The Client SDK with your own tool loop", "Managed Agents in a hosted sandbox", "The Claude Code CLI in interactive mode"),
        ),
        "6979481f-526d-4f44-a022-3a247142c8f2": (
            "In the Messages API, what stop_reason signals that your code must run a client tool?",
            "tool_use",
            ("end_turn", "pause_turn", "max_tokens"),
        ),
        "3f33be5f-cff8-47f4-b905-d41d61abb789": (
            "A project subagent and a user subagent share a name. Which one does Claude Code use?",
            "The project subagent",
            ("The user subagent", "The most recently edited one", "Neither, startup fails"),
        ),
        "be81edea-fbad-4ea7-a79b-48b17cba3e4d": (
            "Which factor is described as by far the most important for tool-use performance?",
            "Detailed tool descriptions",
            ("Short tool names", "Many input examples", "Fewer required parameters"),
        ),
        "2b2255bc-78e0-4cd5-ad92-bcd53ccf99bd": (
            "Instead of separate create_pr, review_pr and merge_pr tools, what design is recommended?",
            "One tool with an action parameter",
            ("Three tools with longer descriptions", "A subagent for each operation", "A separate MCP server per tool"),
        ),
        "3814d9b6-67e9-421a-b317-5184b6fb04ed": (
            "Why does a search_contacts tool usually beat a list_contacts tool for an agent?",
            "It avoids flooding context with irrelevant records",
            ("Agents cannot paginate list results", "List tools always need extra auth", "Search tools skip the permission prompt"),
        ),
        "72cd8667-ccc4-475e-8111-36aacafd35aa": (
            "Which tool error message gives Claude the best chance to recover?",
            "Rate limit exceeded. Retry after 60 seconds.",
            ("failed", "Error code 0x80004005", "Unexpected exception in handler"),
        ),
        "e2040fc2-687a-4155-b45c-a0417bc7d75e": (
            "A tool call is missing a required parameter and you return an is_error result. What does Claude usually do?",
            "Retry 2 to 3 times with corrections",
            ("End the conversation with an error", "Stop calling tools for the session", "Ask the API to repair the input"),
        ),
        "63351a67-0bf2-4a0f-870d-f028cb66120b": (
            "A tool returns webpage text that may contain hidden instructions. Where should that content go?",
            "Inside the tool_result block",
            ("In the system prompt", "In a plain user text block", "In the tool description"),
        ),
        "1e43b4aa-5c4c-4f17-a406-69a99364c017": (
            "An MCP host connects to three servers. How many MCP clients does it create?",
            "Three, one per server",
            ("One shared client", "Six, one per direction", "One per tool exposed"),
        ),
        "b74419c7-5a43-4379-b1fa-1faac9e9df71": (
            "Which message format does the MCP data layer use?",
            "JSON-RPC 2.0",
            ("GraphQL", "Protocol Buffers over gRPC", "REST with OpenAPI"),
        ),
        "85e4e76c-1010-4ce7-b7bc-17776cc05e8e": (
            "In MCP, which server feature is model-controlled, meaning the model decides when to call it?",
            "Tools",
            ("Resources", "Prompts", "Elicitation"),
        ),
        "86921a97-48bf-4374-bc9b-4adbef7e1257": (
            "Which MCP primitive is user-controlled and often exposed as a slash command?",
            "Prompts",
            ("Tools", "Resources", "Notifications"),
        ),
        "850b469f-6adc-40ac-b0a1-fa83a55b0c08": (
            "Which Claude Code settings source has the highest precedence?",
            "Managed settings",
            ("The --settings command-line flag", "Project local settings", "User settings"),
        ),
        "b6013900-0c29-419f-9edf-521bccd3e49e": (
            "Where should you put personal Claude Code overrides for one project that teammates should not get?",
            ".claude/settings.local.json",
            (".claude/settings.json", "~/.claude/settings.json", ".mcp.json"),
        ),
        "51199392-7254-412a-a096-dc8213ec9fe6": (
            "A deny rule Bash(aws *) and an allow rule Bash(aws s3 ls) both match a command. What happens?",
            "The command is denied",
            ("It runs, as the narrower rule wins", "Claude Code prompts the user", "The last file loaded decides"),
        ),
        "c19b3f90-705c-4e7e-9222-8b2c04f4f21c": (
            "Which permission rule allows every tool from an MCP server named github?",
            "mcp__github__*",
            ("mcp__*", "github__*", "Bash(github *)"),
        ),
        "14b9f38e-2fd4-4a6c-a98e-1d1fe1a030c1": (
            "You must guarantee Claude Code never runs a certain action. What should you use instead of a CLAUDE.md rule?",
            "A PreToolUse hook",
            ("A longer CLAUDE.md instruction", "An auto memory note", "A CLAUDE.local.md entry"),
        ),
        "389c71ad-b691-4862-a57b-43cbd0a5b73c": (
            "A PreToolUse hook exits with code 2. What happens?",
            "The call is blocked, stderr given as reason",
            ("The tool runs and stderr is only logged", "The whole Claude Code session ends", "The user is asked to approve the call"),
        ),
        "c9a8cff3-64b9-4ad4-b337-05199094d85f": (
            "When does the full body of a Claude Code skill load into context?",
            "Only when the skill is invoked",
            ("At every session start", "Whenever CLAUDE.md loads", "After each compaction"),
        ),
        "2a602922-9a52-4405-b459-246e5e6cd3fc": (
            "Which file holds project-scoped MCP servers that the team shares through version control?",
            ".mcp.json at the project root",
            ("~/.claude.json", ".claude/settings.local.json", "~/.claude/mcp.json"),
        ),
        "a73fa09f-aed5-45c3-8e9a-f4c597b0e454": (
            "Which flag runs Claude Code non-interactively, for example in a CI script?",
            "-p",
            ("--continue", "--verbose", "--resume"),
        ),
        "bf175c7b-0050-4245-a683-6bcb2db8eaec": (
            "Which two frontmatter fields are required in a Claude Code subagent file?",
            "name and description",
            ("name and tools", "description and model", "name and model"),
        ),
        "713fa656-e3bb-4cbb-a027-c6b0b321d7c2": (
            "How many examples does prompting guidance suggest including for best results?",
            "3 to 5",
            ("Exactly 1", "10 to 20", "At least 50"),
        ),
        "9dfcc04b-f254-416a-a11b-c03cc5f0621e": (
            "A prompt includes a 30,000-token report. Where should the question go?",
            "At the end, after the report",
            ("At the very start, before the report", "In a separate later request", "Repeated inside every section"),
        ),
        "d605bdd7-e55c-42c0-b499-113943b2e52b": (
            "Why wrap prompt parts in tags such as <instructions>, <context> and <input>?",
            "So Claude parses mixed content clearly",
            ("To switch on structured outputs mode", "To lower the input token price", "To trigger extended thinking mode"),
        ),
        "8de5218f-4297-4c01-a623-5aa20d8c6a3f": (
            "Prefilling the last assistant turn is incompatible with JSON outputs. Which feature provides a JSON-shaped response instead?",
            "Structured outputs",
            ("A higher temperature", "A stop sequence of '}'", "A longer system prompt"),
        ),
        "008b908c-397e-49e0-ac00-3c175a7868fd": (
            "Why explain the reason behind an instruction, not just state it?",
            "It tells Claude more about your goals",
            ("It disables default safety behavior", "It lets Claude skip the system prompt", "It reduces the output token count"),
        ),
        "0757dbaa-8794-4897-aacd-c185a945e081": (
            "In a structured-output JSON schema, what must additionalProperties be set to on objects?",
            "false",
            ("true", "An empty object", "It must be omitted"),
        ),
        "faf3acbc-6b8b-4600-94ed-d5c33d9e5827": (
            "A structured-output response ends with stop_reason max_tokens. What is the risk?",
            "Truncated JSON that may not match the schema",
            ("A 400 error from the API instead of output", "The schema is ignored for later requests", "The response is not billed at all"),
        ),
        "ca28dbbb-70be-431d-ab4e-d6c930b0a475": (
            "Which JSON Schema feature is not supported by structured outputs?",
            "Minimum and maximum limits",
            ("enum value lists", "required field lists", "anyOf union types"),
        ),
        "07d2194b-e149-46bf-ba5b-fb54a21a7121": (
            "What does tool_choice set to any tell Claude?",
            "It must call some tool, of its choosing",
            ("It may answer without calling a tool", "It must call one tool you name", "It may not call any of the tools"),
        ),
        "ef7499f9-e81a-4af0-b5f9-a837c3e8b227": (
            "How do you make a Claude Code CLI run return output that matches a specific JSON Schema?",
            "Use --output-format json with --json-schema",
            ("Use --output-format stream-json alone", "Put the schema in --append-system-prompt", "Set a schema key with --settings"),
        ),
        "0d376067-dc78-4826-9c14-2b3698d555bf": (
            "What happens if the input alone is larger than the model's context window?",
            "The API returns a 400 'prompt is too long' error",
            ("The oldest turns are silently dropped", "Output stops with model_context_window_exceeded", "Compaction runs automatically"),
        ),
        "5ad94f1f-f7f9-4d06-9901-64e874e889ab": (
            "With thinking on, what must you send back alongside a tool result?",
            "The unmodified thinking block and signature",
            ("Only the final text block of the turn", "A short summary of the thinking", "Nothing, since thinking is always dropped"),
        ),
        "d2177db3-e465-477b-b80c-7dc98720c9c4": (
            "What is the default lifetime of a prompt cache entry?",
            "5 minutes",
            ("1 minute", "1 hour", "24 hours"),
        ),
        "6d682a18-0057-48e0-b5ba-27b4d1b6cbf6": (
            "Which change invalidates the entire prompt cache, not just the message blocks?",
            "Editing a tool definition",
            ("Changing tool_choice", "Adding an image to a message", "Appending a new user message"),
        ),
        "8497de7d-8a11-4f01-a794-d9b1540b993a": (
            "What term describes a model's recall getting worse as more tokens fill its context?",
            "Context rot",
            ("Context drift", "Attention collapse", "Token decay"),
        ),
        "362a5f15-8262-494d-95c9-c988a7838f1d": (
            "An agent keeps file paths and stored queries, then loads data with tools only when needed. What is this called?",
            "Just-in-time context retrieval",
            ("Context compaction", "Tool result clearing", "Upfront retrieval"),
        ),
        "1cc62f9d-dd0f-4166-a62e-dbcfb2c3ee93": (
            "In a sub-agent architecture for long tasks, what should each sub-agent return to the lead agent?",
            "A condensed summary of its work",
            ("Its full raw transcript", "Every tool result it received", "Only a pass or fail flag"),
        ),
    },
}


def load_review(issue: int) -> dict:
    return json.loads((QUALITY_ROOT / f"review-{issue}.json").read_text(encoding="utf-8"))


def exam_files(exam: dict) -> list[Path]:
    return sorted((SOURCE_ITEMS_ROOT / "exams").glob(f"{exam['file_stem']}*.json"))


def raw_exam_items(exam: dict) -> list[dict]:
    return [raw for path in exam_files(exam) for raw in json.loads(path.read_text(encoding="utf-8"))]


def sentence_count(text: str) -> int:
    return len(SENTENCE_BREAK.split(text.strip())) if text.strip() else 0


def domain_keywords(item: SourceItem, exam: dict) -> list[str]:
    return [k for k in (item.keywords or []) if k in exam["weights"]]


def whole_sets() -> list[tuple[str, dict]]:
    return [(name, exam) for name, exam in EXAMS.items() if exam.get("whole_set")]


def is_iso_date(value: object) -> bool:
    try:
        date.fromisoformat(str(value))
    except ValueError:
        return False
    return True


class SentenceCountTests(unittest.TestCase):
    def test_lowercase_sentence_start_exceeds_explanation_limit(self) -> None:
        explanation = "The first step is ready. npm runs the checks. The report is saved. Review the result."
        count = sentence_count(explanation)

        self.assertEqual(count, 4)
        with self.assertRaises(AssertionError):
            self.assertIn(count, (1, 2, 3))

    def test_abbreviation_stays_within_its_sentence(self) -> None:
        for abbreviation in ("e.g.", "i.e.", "E.g."):
            with self.subTest(abbreviation=abbreviation):
                self.assertEqual(sentence_count(f"Use a package manager, {abbreviation} npm. Review the result."), 2)

    def test_sentence_starts_keep_existing_quote_and_parenthesis_support(self) -> None:
        for explanation, expected in (
            ("The check passed. 'npm' runs next.", 2),
            ("The check passed. (npm runs next.)", 2),
            ("The check passed! npm runs next? Review the result.", 3),
        ):
            with self.subTest(explanation=explanation):
                self.assertEqual(sentence_count(explanation), expected)


class ExamBankTests(unittest.TestCase):
    items: dict[str, SourceItem]
    reviews: dict[int, dict]
    latest_rows: dict[str, dict]
    added: dict[int, list[str]]

    @classmethod
    def setUpClass(cls) -> None:
        cls.items = {item.item_id: item for item in load_source_items()}
        cls.reviews = {s["issue"]: load_review(s["issue"]) for s in SLICES}
        cls.latest_rows = {}
        cls.added = {}
        for entry in SLICES:
            issue = entry["issue"]
            known = set(EXAMS[entry["exam"]]["original_ids"]) | set(cls.latest_rows)
            rows = cls.reviews[issue]["items"]
            cls.added[issue] = [r["itemId"] for r in rows if r["itemId"] not in known]
            cls.latest_rows.update({r["itemId"]: r for r in rows})

    def added_items(self, entry: dict) -> list[SourceItem]:
        ids = self.added[entry["issue"]]
        self.assertEqual([i for i in ids if i not in self.items], [], "reviewed ids missing from the seed source")
        return [self.items[i] for i in ids]

    # AC1
    def test_set_size_and_visibility(self) -> None:
        for name, exam in EXAMS.items():
            with self.subTest(exam=name):
                public = [r for r in raw_exam_items(exam) if r.get("isPrivate") is not True]
                self.assertGreaterEqual(len(public), exam["min_items"])

    def test_original_items_remain_first_in_file_order(self) -> None:
        for name, exam in EXAMS.items():
            with self.subTest(exam=name):
                ids = [r["itemId"] for r in raw_exam_items(exam)]
                originals = exam["original_ids"]
                self.assertEqual(ids[: len(originals)], originals)

    def test_file_layout(self) -> None:
        for name, exam in EXAMS.items():
            with self.subTest(exam=name):
                files = exam_files(exam)
                sizes = [len(json.loads(p.read_text(encoding="utf-8"))) for p in files]
                stem = exam["file_stem"]
                if sum(sizes) <= MAX_ITEMS_PER_FILE:
                    self.assertEqual([p.name for p in files], [f"{stem}.json"])
                else:
                    self.assertEqual([p.name for p in files], [f"{stem}.{n:03d}.json" for n in range(1, len(files) + 1)])
                    self.assertEqual(sizes[:-1], [MAX_ITEMS_PER_FILE] * (len(files) - 1))
                    self.assertLessEqual(sizes[-1], MAX_ITEMS_PER_FILE)

    # AC2
    def test_added_items_are_well_formed(self) -> None:
        for entry in SLICES:
            exam = EXAMS[entry["exam"]]
            self.assertEqual(len(self.added[entry["issue"]]), entry["added"])
            self.assertEqual(len(set(self.added[entry["issue"]])), entry["added"])
            exam_paths = set(exam_files(exam))
            for item in self.added_items(entry):
                with self.subTest(issue=entry["issue"], item=item.item_id):
                    self.assertIn(item.path, exam_paths)
                    self.assertEqual(len(domain_keywords(item, exam)), 1)
                    options = [item.correct_answer, *item.incorrect_answers]
                    self.assertEqual(len(options), 4)
                    self.assertTrue(all(options))
                    self.assertEqual(len({norm(o) for o in options}), 4)
                    self.assertEqual([o for o in options if BANNED_OPTION.search(o)], [])
                    url = urlparse(item.source or "")
                    self.assertEqual(url.scheme, "https")
                    self.assertIn(url.hostname, exam["hosts"])

    # AC3
    def test_added_domain_spread(self) -> None:
        for entry in SLICES:
            exam = EXAMS[entry["exam"]]
            counts = Counter(k for item in self.added_items(entry) for k in domain_keywords(item, exam))
            for domain, target in entry["domain_targets"].items():
                with self.subTest(issue=entry["issue"], domain=domain):
                    self.assertLessEqual(abs(counts[domain] - target), entry["tolerance"], dict(counts))

    # Whole set (#938 AC3)
    def exam_items(self, exam: dict) -> list[SourceItem]:
        return [self.items[r["itemId"]] for r in raw_exam_items(exam)]

    def test_whole_set_items_are_well_sourced_and_explained(self) -> None:
        for name, exam in whole_sets():
            for item in self.exam_items(exam):
                with self.subTest(exam=name, item=item.item_id):
                    self.assertEqual(len(domain_keywords(item, exam)), 1)
                    url = urlparse(item.source or "")
                    self.assertEqual(url.scheme, "https")
                    self.assertIn(url.hostname, exam["hosts"])
                    self.assertIn(sentence_count(item.explanation or ""), (1, 2, 3))

    def test_whole_set_domain_shares_follow_the_weights(self) -> None:
        for name, exam in whole_sets():
            items = self.exam_items(exam)
            counts = Counter(k for item in items for k in domain_keywords(item, exam))
            for domain, weight in exam["weights"].items():
                with self.subTest(exam=name, domain=domain):
                    share = 100 * counts[domain] / len(items)
                    self.assertLessEqual(abs(share - weight), MAX_SHARE_DRIFT, dict(counts))

    def test_whole_set_items_are_all_reviewed(self) -> None:
        # Source status, check date, hash and reviewer fields of these rows are checked by the row tests below.
        for name, exam in whole_sets():
            with self.subTest(exam=name):
                missing = [i.item_id for i in self.exam_items(exam) if i.item_id not in self.latest_rows]
                self.assertEqual(missing, [])

    # Frozen originals (#938 AC6)
    def test_original_items_are_unchanged_unless_an_error_is_recorded(self) -> None:
        for name, frozen in FROZEN_ORIGINALS.items():
            self.assertEqual(list(frozen), EXAMS[name]["original_ids"])
            for item_id, (question, correct, incorrect) in frozen.items():
                with self.subTest(exam=name, item=item_id):
                    self.assertIn(item_id, self.items)
                    item = self.items[item_id]
                    actual = (item.question, item.correct_answer, tuple(item.incorrect_answers))
                    changed = [f for f, now, then in zip(FROZEN_FIELDS, actual, (question, correct, incorrect)) if now != then]
                    # A later review row may drop the note, so every review that lists the item is searched.
                    corrections = [
                        row["correction"]
                        for review in self.reviews.values()
                        for row in review["items"]
                        if row["itemId"] == item_id and row.get("correction")
                    ]
                    recorded = {f for c in corrections for f in c["fields"]}
                    self.assertEqual([f for f in changed if f not in recorded], [], "changed without a recorded error")
                    for correction in corrections:
                        self.assertTrue(str(correction.get("error") or "").strip())
                        self.assertRegex(str(correction.get("source") or ""), r"^https://\S+$")

    # AC4
    def test_review_records_guide(self) -> None:
        for entry in SLICES:
            with self.subTest(issue=entry["issue"]):
                guide = self.reviews[entry["issue"]]["guide"]
                self.assertTrue(guide.get("version") or guide.get("source"))
                self.assertEqual(urlparse(guide["source"]).scheme, "https")
                self.assertTrue(is_iso_date(guide["checkedOn"]))
                self.assertEqual(guide["weights"], EXAMS[entry["exam"]]["weights"])
                self.assertIs(guide["weightsVerified"], True)

    def test_review_rows_describe_each_item(self) -> None:
        for entry in SLICES:
            rows = self.reviews[entry["issue"]]["items"]
            ids = [r["itemId"] for r in rows]
            self.assertEqual(len(ids), len(set(ids)), f"review-{entry['issue']}.json lists an item twice")
        for item_id, row in self.latest_rows.items():
            with self.subTest(item=item_id):
                self.assertIn(item_id, self.items)
                item = self.items[item_id]
                self.assertIn(row["questionType"], QUESTION_TYPES)
                self.assertEqual(row["sourceUrl"], item.source)
                self.assertEqual(row["sourceStatus"], 200)
                self.assertTrue(is_iso_date(row["checkedOn"]))

    def test_review_rows_match_seed_items(self) -> None:
        exams_by_id = {r["itemId"]: EXAMS[s["exam"]] for s in SLICES for r in self.reviews[s["issue"]]["items"]}
        for item_id, row in self.latest_rows.items():
            with self.subTest(item=item_id):
                item = self.items[item_id]
                self.assertEqual(row["contentHash"], content_hash(item))
                self.assertEqual([row["domain"]], domain_keywords(item, exams_by_id[item_id]))

    def test_course_bank_reviews_cover_every_seed_item_and_source(self) -> None:
        for issue, name in ((986, "ai-fluency"), (987, "ai-foundations"), (988, "genai-fundamentals"), (989, "ibm-ai-fundamentals")):
            with self.subTest(issue=issue):
                rows = self.reviews[issue]["items"]
                items = self.exam_items(EXAMS[name])
                self.assertEqual({row["itemId"] for row in rows}, {item.item_id for item in items})
                self.assertGreaterEqual(len({urlparse(item.source or "").hostname for item in items}), 2)
                ledger = {(row["itemId"], row["level"], row["callId"]): row for row in read_rows(ledger_path("exams")) if row.get("callId")}
                for row in rows:
                    with self.subTest(item=row["itemId"]):
                        self.assertIn(row["difficulty"], ("easy", "medium", "challenging"))
                        self.assertIn(row["reviewerDifficulty"], ("easy", "medium", "hard"))
                        self.assertRegex(row["finalSourceUrl"], r"^https://\S+$")
                        self.assertIs(row["multipleDefensibleAnswers"], False)
                        blind = ledger[(row["itemId"], "L1", row["blindReviewCallId"])]
                        grounded = ledger[(row["itemId"], "L2", row["sourceReviewCallId"])]
                        self.assertEqual(blind["status"], "blind-agree")
                        self.assertEqual(blind["answer"], row["reviewerAnswer"])
                        self.assertEqual(blind["contentHash"], row["contentHash"])
                        self.assertEqual(grounded["status"], "source-verified")
                        self.assertEqual(grounded["contentHash"], row["contentHash"])
                        self.assertEqual(grounded["sourceUrl"], row["sourceUrl"])
                        self.assertTrue(grounded["quote"] and grounded["sourceTextHash"])

    def test_reviewer_answer_recorded(self) -> None:
        missing = [i for i, r in self.latest_rows.items() if not str(r.get("reviewerAnswer") or "").strip()]
        self.assertEqual(missing, [], f"{len(missing)} item(s) have no independent reviewerAnswer")

    def test_reviewer_disagreements_are_resolved(self) -> None:
        for item_id, row in self.latest_rows.items():
            answer = str(row.get("reviewerAnswer") or "").strip()
            if answer and norm(answer) != norm(self.items[item_id].correct_answer):
                with self.subTest(item=item_id):
                    self.assertRegex(str(row.get("resolution") or ""), r"https://\S+")

    # AC5
    def test_added_items_are_mostly_scenarios(self) -> None:
        for entry in SLICES:
            with self.subTest(issue=entry["issue"]):
                ids = self.added[entry["issue"]]
                scenarios = sum(self.latest_rows[i]["questionType"] == "scenario" for i in ids)
                self.assertGreaterEqual(scenarios, MIN_SCENARIO_SHARE * len(ids))

    def test_added_explanations_are_one_to_three_sentences(self) -> None:
        for entry in SLICES:
            for item in self.added_items(entry):
                with self.subTest(item=item.item_id):
                    self.assertIn(sentence_count(item.explanation or ""), (1, 2, 3))

    def test_reviewer_explanation_check_passes(self) -> None:
        missing = [i for i, r in self.latest_rows.items() if r.get("explanationCheck") != "pass"]
        self.assertEqual(missing, [], f"{len(missing)} item(s) have no passing independent explanationCheck")

    # AC6
    def test_added_questions_are_not_near_duplicates(self) -> None:
        exam_items = [item for item in self.items.values() if item.category == "exams"]
        related_tech = [
            item for item in self.items.values()
            if item.category == "tech" and item.navigation_keyword1 in ("ai-ml", "genai-for-devs")
        ]
        found: set[tuple[str, str]] = set()
        for entry in SLICES:
            candidates = [*exam_items, *related_tech] if entry["exam"] in ("ai-fluency", "ai-foundations", "genai-fundamentals", "ibm-ai-fundamentals") else exam_items
            for added in self.added_items(entry):
                for other in candidates:
                    if other.item_id == added.item_id:
                        continue
                    # One pair per call: the shared tokenizing and threshold, without the report's 200-pair cap.
                    if norm(added.question) == norm(other.question) or near_duplicates((added, other)):
                        found.add(tuple(sorted((added.item_id, other.item_id))))
        self.assertEqual(sorted(found), [])


if __name__ == "__main__":
    unittest.main()
