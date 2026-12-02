# Quizymode User Guide

**App:** [www.quizymode.com](https://www.quizymode.com)

This guide provides an overview of the main screens available to signed-in users on desktop and larger screens.
_Screenshots are captured from the live site and published to [GitHub Pages](https://yanis-kr.github.io/Quizymode/) by the Publish User Guide workflow. The images here show the latest published guide, which may differ from this repo version._

## Table of Contents

- [Home](#home)
- [Featured](#featured)
- [Browsing the Taxonomy](#browsing-the-taxonomy)
- [Building Your Collection](#building-your-collection)
- [Collections](#collections)
- [Adding Questions](#adding-questions)
- [Other Pages](#other-pages)
- [FAQ](#faq)

## Home

### Home

The home page is the main entry point for Quizymode. Its primary action starts a five-question quiz of quick questions from flags to space to AI, with no account or intermediate page; after each answer a short "Did you know?" card appears, and at the end you can pick what to explore next. Category cards remain available immediately, while featured topics and recently added public collections add more ways to browse when those services are available. The footer provides access to the User Guide, Feedback, Categories Map, and About from anywhere in the app.

![Home](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/01.home.png "Home")

## Featured

### Featured

The **Featured** page at `/featured` showcases hand-picked topics and collections curated by the Quizymode team. Use the **Topics / Collections** tab switcher to move between the two types, and use the **Sort** control to order cards by **Last Modified** (newest first, the default) or **Name** (A-Z). Each Topic card shows the category and keyword path that scopes it, plus the date the content in that topic was last updated. Each Collection card shows the collection description, question count, and last-modified date. Clicking a card navigates directly into that topic's study view or the collection's study page; a **← Back to Featured** link appears at the top of the destination so you can return without using the browser back button.

![Featured](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/02.featured.png "Featured")

## Browsing the Taxonomy

### Categories

The Categories page lists all public subject areas available in Quizymode. You can search categories by name and sort by name, number of questions, or average rating. Clicking a category opens its Topics view, where you can drill down through topics and subtopics to find exactly the questions you want to study.

![Categories](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/03.categories.png "Categories")

### Nav Geography

Clicking a category card (here: Geography) opens the Topics view for that subject area. Each card represents a primary topic (rank-1 keyword) such as Capitals, Physical Geography, or Flags. The breadcrumb at the top shows your current position in the hierarchy and lets you navigate back at any time.

![Nav Geography](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/04.nav-geography.png "Nav Geography")

### Nav Geography Capitals

Selecting a primary topic (here: Capitals) shows the available subtopics (rank-2 keywords) for that scope such as World, Europe, or Americas. These are the deepest navigable buckets in the hierarchy.

![Nav Geography Capitals](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/05.nav-geography-capitals.png "Nav Geography Capitals")

### Nav Geography Capitals World

Selecting a subtopic (here: World) reaches the leaf level and shows the actual quiz questions. At this level the view automatically switches from Topics to **List** mode, showing each question, correct answer, and available actions. You can switch between List, Flashcards, and Quiz modes using the mode buttons at the top.

![Nav Geography Capitals World](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/06.nav-geography-capitals-world.png "Nav Geography Capitals World")

### Mode Flashcards

**Flashcards mode** shows one question at a time as a card. The correct answer is shown first; clicking the card flips it to reveal the question and explanation. Use the arrow controls to move to the next or previous card. This mode is ideal for self-testing with spaced repetition.

![Mode Flashcards](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/07.mode-flashcards.png "Mode Flashcards")

### Mode Quiz

**Quiz mode** presents each question as multiple choice with the correct answer shuffled among the incorrect options. Your first submitted answer is locked for that run, and revisiting a question restores its answer and feedback. After every question is answered, **View results** shows your score and offers mistake review or a replay of the same quiz.

![Mode Quiz](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/08.mode-quiz.png "Mode Quiz")

## Building Your Collection

### Questions Add To Collection

Each question in study views includes collection controls. The folder button shows your current active collection, and the **+** button adds that question to it immediately with no confirmation. On list cards the controls sit to the right; in other study modes they appear beneath the question content.

![Questions Add To Collection](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/09.items-add-to-collection.png "Questions Add To Collection")

### Questions Collection Badges

After adding questions to your active collection, those questions show a filled collection badge so you can see at a glance what is already included. While a question is already in the active collection, its **+** button is disabled until you remove it or switch to a different active collection.

![Questions Collection Badges](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/10.items-collection-badges.png "Questions Collection Badges")

### Questions Collection Removed

Clicking the **minus icon** removes a question from your active collection immediately. The filled collection badge disappears and the **+** button becomes available again, so you can add the question back later if needed.

![Questions Collection Removed](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/11.items-collection-removed.png "Questions Collection Removed")

### Active Collection Selector

Your **active collection** is the collection that receives questions when you click **+**. From any question, click the folder button or the active collection name beside it to open **Manage Collections**. There you can create another collection, mark it active with the radio button, and then continue adding questions into that newly active collection.

![Active Collection Selector](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/12.active-collection-selector.png "Active Collection Selector")

### Collection New

Click **New collection** to create another collection. Give it a name and an optional description, then save. Once created it appears in your collections list and you can set it as the active collection to start adding questions to it.

![Collection New](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/13.collection-new.png "Collection New")

### Collections Mine Two

After creating a second collection, the **My Collections** tab shows both cards together. Each card shows the collection name, question count, and action icons for edit, active, copy link, and delete. The active collection uses a filled active icon so you can tell where one-click question adds will go.

![Collections Mine Two](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/14.collections-mine-two.png "Collections Mine Two")

### Keyword Filter

Questions in List mode show their keywords as small tags. Clicking a keyword tag instantly filters the list to show only questions that share that tag. This is useful for focusing on a specific sub-topic within a broader scope.

![Keyword Filter](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/15.keyword-filter.png "Keyword Filter")

### Question Detail

Clicking the **eye icon** on a list card opens the question detail page. This page shows extra information that is not visible in the regular list, flashcard, or quiz views, such as the full answer block, incorrect options, explanation, source, visibility, created metadata, keywords, and collections.

![Question Detail](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/16.item-detail.png "Question Detail")

### Question Rating Five Stars

On the question detail page, signed-in users can rate a question by clicking one of the five stars. The rating saves immediately; clicking the same star again removes your rating. The row also shows the current average rating and total rating count.

![Question Rating Five Stars](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/17.item-rating-five-stars.png "Question Rating Five Stars")

### Question Comment Added

From the question detail page, the **Comments** button opens a drawer where you can read existing discussion and post your own note without losing your place. After you type a comment and click **Post Comment**, it appears in the thread immediately with your name and timestamp.

![Question Comment Added](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/18.item-comment-added.png "Question Comment Added")

## Collections

### Collections Mine

The **My Collections** tab shows all collections you own once the page finishes loading. Each card displays the collection name, description, question count, and sharing state, along with icon actions to edit it, make it active, copy its link, or delete it. You can also create a new collection from this tab.

![Collections Mine](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/19.collections-mine.png "Collections Mine")

### Collection Detail

Clicking a collection card opens that collection's study page. The page keeps **Collections** as the active navigation area and shows mode tabs for **List**, **Flashcards**, and **Quiz** so you can study the same collection in different ways. Owners can also remove questions or manage which collection is currently active from here.

![Collection Detail](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/20.collection-detail.png "Collection Detail")

### Collection Detail Flashcards

Collections support the same **Flashcards** mode as category pages. Each question in the collection is presented as a flip card: answer first, then question and explanation when flipped.

![Collection Detail Flashcards](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/21.collection-detail-flashcards.png "Collection Detail Flashcards")

### Collection Detail Quiz

Collections also support **Quiz** mode: the full playable collection becomes a multiple-choice run with first-answer scoring. After completing the quiz, you can review missed questions, return to results, or replay the same collection roster.

![Collection Detail Quiz](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/22.collection-detail-quiz.png "Collection Detail Quiz")

### Collection Settings Public

From **My Collections**, click **Edit collection** on a card to open its settings modal. Turning on **Shared with others** and saving makes the collection public: it appears in Discover and anyone with the shareable link can study it. New collections start private by default.

![Collection Settings Public](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/23.collection-settings-public.png "Collection Settings Public")

### Collections Discover Public

Once you make a collection public it immediately appears in the Discover tab alongside the built-in Sample collection. Other users can find it by searching, browse its questions, and bookmark it.

![Collections Discover Public](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/24.collections-discover-public.png "Collections Discover Public")

### Collection Bookmark

Clicking the **Bookmark** button on a collection card in Discover saves it to your Bookmarked Collections tab. Bookmarks are personal: they do not affect the collection or its owner. The bookmark button toggles, so clicking it again removes the bookmark.

![Collection Bookmark](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/25.collection-bookmark.png "Collection Bookmark")

### Collections Bookmarked

The **Bookmarked** tab shows all collections you have bookmarked. You can open any of them directly, study their questions, or remove the bookmark. This is useful for keeping quick access to public collections you study regularly.

![Collections Bookmarked](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/26.collections-bookmarked.png "Collections Bookmarked")

## Adding Questions

### Add Questions

The Add Questions hub is the central starting point for creating new quiz content. It provides a Topic and tags block where you choose category, primary topic (rank 1), subtopic (rank 2), and optional extra keywords. The same scope is forwarded to whichever creation method you pick. From here you can open the single-question create form, the Import questions flow (paste text or a file), or Upload notes to turn a study guide into a quiz. If you have an active collection, a banner reminds you that newly created questions will be added to it automatically.

![Add Questions](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/27.add-items.png "Add Questions")

### Add Questions Prepopulated

When you click the **Add** button while browsing a specific scope in Categories, the Add Questions page opens with that scope already filled in: category, primary topic, and subtopic are pre-selected. The first time you visit you will see a brief content compliance notice; after clicking **I understand**, the page stays open with the selected scope ready for you to use.

![Add Questions Prepopulated](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/28.add-items-prepopulated.png "Add Questions Prepopulated")

### Add New Question

The Create Question form lets you write a single quiz question from scratch. Fill in the question, one correct answer, up to three incorrect answer options, an optional explanation, and a source URL. Category, primary topic, and subtopic are required and must be chosen from the taxonomy. You can add extra keywords. Successfully created questions are automatically added to your active collection.

![Add New Question](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/29.add-new-item.png "Add New Question")

## Other Pages

### About

![About](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/30.about.png "About")

### Feedback

![Feedback](https://yanis-kr.github.io/Quizymode/assets/dark/desktop/31.feedback.png "Feedback")

## FAQ

### Why can’t I hear questions read aloud on my phone?

If you’re using an iPhone, turn off Silent Mode and tap the speaker icon again.

### Why can’t I see my saved collections on another device?

If you bookmarked collections while signed out, they’re saved in that browser. Sign in there to add them to your account.

### Why does my starter quiz score show fewer questions than I saw?

Skipped questions don’t count toward your score. If you skip one of five and get the other four right, your score is 4 out of 4.
