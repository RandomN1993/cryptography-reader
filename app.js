(() => {
  'use strict';

  const $ = selector => document.querySelector(selector);
  const readingView = $('#reading-view');
  const detailView = $('#detail-view');
  const reviewView = $('#review-view');
  const eventView = $('#event-view');
  const eventsList = $('#events-list');
  const eventDetail = $('#event-detail');
  const list = $('#articles');
  const empty = $('#empty');
  const featured = $('#featured');
  const search = $('#search');
  const dataStatus = $('#data-status');
  const resultCount = $('#result-count');
  const clearFiltersButton = $('#clear-filters');
  const typeFilters = $('#type-filters');
  const topicFilters = $('#topic-filters');
  const articleDetail = $('#article-detail');
  const apiStatus = $('#api-status');
  const publishStatus = $('#publish-status');
  const candidatesList = $('#candidates');
  const draftsList = $('#drafts');
  const retryReviewButton = $('#retry-review');
  const reviewAuth = $('#review-auth');
  const reviewTokenInput = $('#review-token');
  const publishDialog = $('#publish-dialog');
  const confirmPublishButton = $('#confirm-publish');
  const cancelPublishButton = $('#cancel-publish');
  const publishError = $('#publish-error');

  const state = {
    articles: [],
    events: [],
    eventsStatus: 'loading',
    loaded: false,
    publicStatus: 'loading',
    publicRequest: 0,
    type: 'all',
    topic: 'all',
    route: '',
    readingScroll: 0,
    readingFocusId: '',
    readingFocusDetail: false,
    reviewRequest: 0,
    unsaved: new Map(),
    editorBaseline: '',
    reviewLoading: false,
    reviewLoaded: false,
    reviewToken: '',
    candidates: [],
    candidateVisible: 40,
    showAllCandidates: false,
    candidateScopeAvailable: false,
    drafts: [],
    pendingDraft: null,
    publishRequest: 0,
    publishing: false,
    publishedRecords: [],
    revisionBaseline: '',
    revisionSelection: '',
    revisionPending: null,
    revisionSaving: false,
    editingId: '',
    editorRequest: 0,
    saving: false
  };

  const text = value => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  const first = (...values) => values.map(text).find(Boolean) || '';
  const escapeHTML = value => text(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
  const safeUrl = value => {
    try {
      const url = new URL(text(value));
      return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
    } catch {
      return '';
    }
  };
  const hashId = value => {
    let hash = 2166136261;
    for (const character of text(value)) {
      hash ^= character.codePointAt(0);
      hash = Math.imul(hash, 16777619);
    }
    return `a-${(hash >>> 0).toString(36)}`;
  };
  // Encoding the complete identity avoids the collisions of the old 32-bit hash.
  // Published records get an immutable id; older records retain their URL identity.
  const stableId = (kind, value) => {
    const bytes = new TextEncoder().encode(text(value));
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return `v1-${kind}-${btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
  };
  const languageAttribute = value => /[A-Za-z]/.test(value) && /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u.test(value) ? ' lang="en"' : '';
  const externalLink = (url, label, className = '', context = '') => url
    ? `<a${className ? ` class="${className}"` : ''} href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(label)}${context ? `<span class="sr-only">：${escapeHTML(context)}</span>` : ''}<span class="sr-only">（外部链接，在新窗口打开）</span><span aria-hidden="true"> ↗</span></a>`
    : '';

  function dateLabel(date, short = false) {
    const value = text(date);
    if (!value) return '日期未注明';
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) {
      const parsed = Date.parse(value);
      if (!Number.isFinite(parsed)) return value;
      const day = new Date(parsed);
      return short ? `${day.getUTCMonth() + 1}月${day.getUTCDate()}日` : `${day.getUTCFullYear()}年${day.getUTCMonth() + 1}月${day.getUTCDate()}日`;
    }
    if (short) return `${Number(match[2])}月${Number(match[3])}日`;
    return `${match[1]}年${Number(match[2])}月${Number(match[3])}日`;
  }

  function timeHTML(date, short = false) {
    const value = text(date);
    const parsed = Date.parse(value);
    const machineDate = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : Number.isFinite(parsed) ? new Date(parsed).toISOString() : '';
    return `<time${machineDate ? ` datetime="${escapeHTML(machineDate)}"` : ''}>${escapeHTML(dateLabel(date, short))}</time>`;
  }

  function inferType(item, source, category) {
    const explicit = first(item.content_type, item.contentType, item.kind, item.format);
    if (explicit) return explicit;
    const combined = [item.title, source, category, item.url].join(' ');
    if (/国家密码管理局|CISA|NIST/i.test(source) || /政策|标准/.test(category)) return '标准与政策';
    if (/IACR|ePrint/i.test(source) || /formalization/i.test(item.title)) return '论文与预印本';
    if (/Anthropic|OpenAI/i.test(source)) return 'AI 公司报告';
    if (/Cloudflare|PQShield/i.test(source) || /工程|部署|开源|产品/i.test(combined)) return '产业与实践';
    if (/论文|预印本/i.test(category)) return '论文与预印本';
    return '研究与评论';
  }

  function normalizeRevisions(value) {
    if (!Array.isArray(value)) return [];
    return value.map(revision => {
      if (typeof revision === 'string') return { date: '', note: revision };
      if (!revision || typeof revision !== 'object') return null;
      const note = first(revision.note, revision.description, revision.summary, revision.change, revision.content);
      return note ? {
        date: first(revision.date, revision.updated_at, revision.updatedAt, revision.created_at),
        note
      } : null;
    }).filter(Boolean);
  }

  function normalizeSources(item, sourceObject, fallbackName, fallbackUrl, fallbackDate) {
    const rawSources = Array.isArray(item.sources) ? item.sources : [];
    const sources = rawSources.map(source => {
      if (typeof source === 'string') return { name: source, title: '', author: '', date: '', url: '' };
      if (!source || typeof source !== 'object') return null;
      return {
        name: first(source.name, source.publisher, source.organization, fallbackName),
        title: first(source.title, source.original_title, source.originalTitle),
        author: first(source.author, source.authors),
        date: first(source.date, source.published_at, source.publishedAt, fallbackDate),
        url: safeUrl(first(source.url, source.link))
      };
    }).filter(Boolean);
    if (!sources.length) {
      sources.push({
        name: fallbackName,
        title: first(item.original_title, item.originalTitle, item.original_name, item.title),
        author: first(item.author, item.authors, sourceObject.author),
        date: fallbackDate,
        url: fallbackUrl
      });
    }
    return sources;
  }

  function normalize(item, index) {
    const sourceObject = typeof item.source === 'object' && item.source ? item.source : {};
    const source = first(sourceObject.name, item.source_name, item.sourceName, item.publisher, item.organization, item.source, '来源未注明');
    const category = first(item.category, item.topic, item.section, '其他');
    const tags = Array.isArray(item.tags) ? item.tags.map(text).filter(Boolean) : [];
    const topics = [...new Set([...tags, category])];
    const title = first(item.title, item.headline, item.name);
    const url = safeUrl(first(item.url, item.link, item.source_url, sourceObject.url));
    const date = first(item.date, item.published_at, item.publishedAt, item.publish_date, item.published, item.publication_date);
    return {
      id: text(item.id) ? stableId('id', item.id) : text(item.slug) ? stableId('slug', item.slug) : url ? stableId('url', url) : stableId('title', title),
      legacyId: hashId(first(item.id, item.slug, url, title, index)),
      aliases: url ? [stableId('url', url), hashId(url)] : [],
      title,
      summary: first(item.summary, item.description, item.abstract, item.excerpt),
      body: first(item.body, item.content, item.full_text),
      type: inferType(item, source, category),
      topics,
      source,
      date,
      collectedAt: first(item.collected_at, item.collectedAt, item.added_at, item.created_at),
      updatedAt: first(item.updated_at, item.updatedAt, item.modified_at),
      readingTime: first(item.reading_time, item.readingTime),
      url,
      sources: normalizeSources(item, sourceObject, source, url, date),
      revisions: normalizeRevisions([item.revisions, item.revision_history, item.revisionHistory].find(Array.isArray))
    };
  }

  function filteredArticles() {
    const query = search.value.trim().toLocaleLowerCase('zh-CN');
    return state.articles.filter(item => {
      const matchesType = state.type === 'all' || item.type === state.type;
      const matchesTopic = state.topic === 'all' || item.topics.includes(state.topic);
      const haystack = [item.title, item.summary, item.body, item.source, item.type, ...item.topics]
        .join(' ').toLocaleLowerCase('zh-CN');
      return matchesType && matchesTopic && haystack.includes(query);
    });
  }

  function readFilterParams() {
    const queryIndex = window.location.hash.indexOf('?');
    return new URLSearchParams(queryIndex === -1 ? window.location.search : window.location.hash.slice(queryIndex + 1));
  }

  function filterQuery() {
    const params = new URLSearchParams();
    if (state.type !== 'all') params.set('type', state.type);
    if (state.topic !== 'all') params.set('topic', state.topic);
    if (search.value.trim()) params.set('q', search.value.trim());
    const query = params.toString();
    return query ? `?${query}` : '';
  }

  function articleHref(item) {
    return `#article=${item.id}${filterQuery()}`;
  }

  function restoreFiltersFromURL() {
    const params = readFilterParams();
    search.value = params.get('q') || '';
    state.type = params.get('type') || 'all';
    state.topic = params.get('topic') || 'all';
    if (state.loaded) {
      if (state.type !== 'all' && !state.articles.some(item => item.type === state.type)) state.type = 'all';
      if (state.topic !== 'all' && !state.articles.some(item => item.topics.includes(state.topic))) state.topic = 'all';
    }
  }

  function syncURL() {
    if (window.location.hash === '#review' || /^#event=/.test(window.location.hash)) return;
    const url = new URL(window.location.href);
    const articleMatch = window.location.hash.match(/^#article=([a-z0-9_-]+)/i);
    const route = articleMatch ? `#article=${articleMatch[1]}` : '#reading';
    url.search = '';
    url.hash = `${route}${filterQuery()}`;
    window.history.replaceState(null, '', `${url.pathname}${url.hash}`);
  }

  function filterButton(group, value, label, count) {
    const selected = (group === 'type' ? state.type : state.topic) === value;
    return `<button class="filter${selected ? ' active' : ''}" type="button" data-filter-group="${group}" data-filter-value="${escapeHTML(value)}" aria-pressed="${selected}"><span>${escapeHTML(label)}</span><span class="filter-count">${count}<span class="sr-only"> 条</span></span></button>`;
  }

  function renderFilters() {
    const typeOrder = ['论文与预印本', '研究与评论', '标准与政策', '产业与实践', 'AI 公司报告'];
    const types = [...new Set(state.articles.map(item => item.type))]
      .sort((a, b) => {
        const aIndex = typeOrder.indexOf(a);
        const bIndex = typeOrder.indexOf(b);
        if (aIndex === -1 && bIndex === -1) return a.localeCompare(b, 'zh-CN');
        if (aIndex === -1) return 1;
        if (bIndex === -1) return -1;
        return aIndex - bIndex;
      });
    const topics = [...new Set(state.articles.flatMap(item => item.topics))]
      .sort((a, b) => a.localeCompare(b, 'zh-CN'));
    typeFilters.innerHTML = filterButton('type', 'all', '全部', state.articles.length) + types.map(type =>
      filterButton('type', type, type, state.articles.filter(item => item.type === type).length)
    ).join('');
    topicFilters.innerHTML = filterButton('topic', 'all', '全部', state.articles.length) + topics.map(topic =>
      filterButton('topic', topic, topic, state.articles.filter(item => item.topics.includes(topic)).length)
    ).join('');
  }

  function updateFilterButtons() {
    document.querySelectorAll('[data-filter-group]').forEach(button => {
      const selected = button.dataset.filterGroup === 'type'
        ? button.dataset.filterValue === state.type
        : button.dataset.filterValue === state.topic;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    clearFiltersButton.hidden = state.type === 'all' && state.topic === 'all' && !search.value.trim();
  }

  function topicLabels(item) {
    return item.topics.map(topic => `<span class="topic-label">${escapeHTML(topic)}</span>`).join('');
  }

  function articleHTML(item) {
    return `<article class="article">
      <div class="article-kind">${escapeHTML(item.type)}</div>
      <div class="article-copy">
        <h4><a href="${articleHref(item)}" data-article-link data-article-id="${item.id}"${languageAttribute(item.title)}>${escapeHTML(item.title)}</a></h4>
        ${item.summary ? `<p class="article-summary">${escapeHTML(item.summary)}</p>` : ''}
        <div class="article-topics">${topicLabels(item)}</div>
      </div>
      <div class="article-meta">
        <strong>${escapeHTML(item.source)}</strong>
        ${externalLink(item.url, '阅读原文', '', item.title)}
        <a class="detail-link" href="${articleHref(item)}" data-article-link data-article-id="${item.id}">查看详情<span class="sr-only">：${escapeHTML(item.title)}</span></a>
      </div>
    </article>`;
  }

  function renderFeatured(item) {
    featured.innerHTML = `<div class="featured-rule" aria-hidden="true"></div>
      <div class="featured-content">
        <p class="section-label">按原文日期排序</p>
        <h2 id="featured-title"><a href="${articleHref(item)}" data-article-link data-article-id="${item.id}"${languageAttribute(item.title)}>${escapeHTML(item.title)}</a></h2>
        <p class="featured-summary">${escapeHTML(item.summary || '暂无编辑摘要，请查看原始来源。')}</p>
        <div class="featured-meta">
          <span>${escapeHTML(item.type)}</span>
          <strong>${escapeHTML(item.source)}</strong>
          ${timeHTML(item.date)}
          ${externalLink(item.url, '阅读原文', '', item.title)}
        </div>
      </div>`;
    featured.hidden = false;
  }

  function renderPublic() {
    if (state.publicStatus !== 'ready') return;
    const results = filteredArticles();
    const isUnfiltered = state.type === 'all' && state.topic === 'all' && !search.value.trim();
    const listResults = isUnfiltered ? results.slice(1) : results;
    resultCount.textContent = `${isUnfiltered ? '共' : '找到'} ${results.length} 条公开内容`;
    featured.hidden = true;
    if (isUnfiltered && results.length) renderFeatured(results[0]);

    const groups = new Map();
    listResults.forEach(item => {
      const key = item.date || '日期未注明';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    });
    list.innerHTML = [...groups.entries()].map(([date, items]) => `<section class="date-group" aria-label="${escapeHTML(dateLabel(date))}">
      <h3 class="date-heading">${timeHTML(date === '日期未注明' ? '' : date)}<span aria-hidden="true"></span></h3>
      <div class="date-articles">${items.map(articleHTML).join('')}</div>
    </section>`).join('');
    list.setAttribute('aria-busy', 'false');
    empty.hidden = results.length > 0;
    if (!results.length) {
      empty.innerHTML = `<p>没有找到符合这些条件的动态。</p><button class="secondary-button" type="button" id="empty-clear">清除搜索与筛选</button>`;
    }
    updateFilterButtons();
  }

  function clearFilters() {
    state.type = 'all';
    state.topic = 'all';
    search.value = '';
    syncURL();
    renderPublic();
  }

  function relatedArticles(item) {
    return state.articles.filter(candidate => candidate.id !== item.id && candidate.topics.some(topic => item.topics.includes(topic))).slice(0, 3);
  }

  function renderDetail(item) {
    $('.back-link').href = `#reading${filterQuery()}`;
    const sources = item.sources.map((source, index) => `<div class="source-record">
      <h3>${index + 1}. ${escapeHTML(source.name || '来源未注明')}</h3>
      <dl>
        ${source.title ? `<div><dt>原文标题</dt><dd${languageAttribute(source.title)}>${escapeHTML(source.title)}</dd></div>` : ''}
        ${source.author ? `<div><dt>作者或机构</dt><dd>${escapeHTML(source.author)}</dd></div>` : ''}
        <div><dt>发布日期</dt><dd>${timeHTML(source.date)}</dd></div>
        <div><dt>直达链接</dt><dd>${source.url ? externalLink(source.url, '打开原始资料', '', source.title || source.name || `${index + 1}`) : '未提供可用链接'}</dd></div>
      </dl>
    </div>`).join('');
    const revisions = item.revisions.length
      ? `<ol class="revision-list">${item.revisions.map(revision => `<li>${revision.date ? `<time>${escapeHTML(revision.date)}</time>` : '时间未注明'}<p>${escapeHTML(revision.note)}</p></li>`).join('')}</ol>`
      : '<p class="quiet-note">暂无公开修订记录。后续更正会注明日期与修改内容。</p>';
    const related = relatedArticles(item);
    const bodyParagraphs = item.body.split(/\n{2,}/).map(text).filter(Boolean);

    articleDetail.innerHTML = `<article class="detail-article">
      <header class="detail-header">
        <div class="detail-labels"><span>${escapeHTML(item.type)}</span>${topicLabels(item)}</div>
        <h1 id="detail-title"${languageAttribute(item.title)}>${escapeHTML(item.title)}</h1>
        <p class="detail-summary">${escapeHTML(item.summary || '暂无编辑摘要，请核对原始来源。')}</p>
        <div class="detail-byline"><strong>${escapeHTML(item.source)}</strong>${timeHTML(item.date)}</div>
        <div class="detail-actions">
          ${externalLink(item.url, '阅读原文', 'primary-button')}
          <button class="secondary-button" id="copy-detail-link" type="button">复制详情链接</button>
        </div>
        <p id="detail-action-status" class="action-status" role="status" aria-live="polite"></p>
      </header>
      <div class="detail-layout">
        <div class="detail-main">
          ${bodyParagraphs.length ? `<section class="detail-body"><h2>正文</h2>${bodyParagraphs.map(paragraph => `<p>${escapeHTML(paragraph)}</p>`).join('')}</section>` : ''}
          <section class="detail-sources">
            <h2>原始资料</h2>
            ${sources}
          </section>
          <section class="detail-revisions">
            <h2>修订记录</h2>
            ${item.updatedAt ? `<p class="revision-updated">最近更新：${timeHTML(item.updatedAt)}</p>` : ''}
            ${revisions}
          </section>
        </div>
        <aside class="detail-aside" aria-labelledby="record-title">
          <h2 id="record-title">收录信息</h2>
          <dl>
            <div><dt>内容类型</dt><dd>${escapeHTML(item.type)}</dd></div>
            <div><dt>主题</dt><dd>${escapeHTML(item.topics.join('、'))}</dd></div>
            <div><dt>原文发布日期</dt><dd>${timeHTML(item.date)}</dd></div>
            ${item.collectedAt ? `<div><dt>本站收录</dt><dd>${timeHTML(item.collectedAt)}</dd></div>` : ''}
            ${item.readingTime ? `<div><dt>预计阅读</dt><dd>${escapeHTML(item.readingTime)}</dd></div>` : ''}
          </dl>
        </aside>
      </div>
      ${related.length ? `<section class="related" aria-labelledby="related-title"><h2 id="related-title">同主题内容</h2><div>${related.map(candidate => `<a href="${articleHref(candidate)}" data-article-link><span>${escapeHTML(candidate.type)}</span><strong${languageAttribute(candidate.title)}>${escapeHTML(candidate.title)}</strong>${timeHTML(candidate.date)}</a>`).join('')}</div></section>` : ''}
    </article>`;
    document.title = `${item.title} | 密码学动态`;
  }

  function setNavigation(route) {
    document.querySelectorAll('[data-nav]').forEach(link => {
      if (link.dataset.nav === route) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
  }

  function showReading(restoreScroll) {
    readingView.hidden = false;
    detailView.hidden = true;
    eventView.hidden = true;
    reviewView.hidden = true;
    document.title = '密码学动态 | 研究者的阅读索引';
    setNavigation('reading');
    if (restoreScroll) requestAnimationFrame(() => {
      const target = [...document.querySelectorAll('[data-article-id]')].find(link => link.dataset.articleId === state.readingFocusId && link.classList.contains('detail-link') === state.readingFocusDetail && !link.closest('[hidden]'));
      (target || $('#feed-title')).focus({ preventScroll: true });
      window.scrollTo({ top: state.readingScroll, behavior: 'instant' });
    });
  }

  function showReview() {
    readingView.hidden = true;
    detailView.hidden = true;
    eventView.hidden = true;
    reviewView.hidden = false;
    document.title = '审核与发布 | 密码学动态';
    setNavigation('review');
    window.scrollTo(0, 0);
    if (!state.reviewLoaded && !state.reviewLoading) loadReview();
  }

  function showDetail(id) {
    readingView.hidden = true;
    detailView.hidden = false;
    reviewView.hidden = true;
    setNavigation('reading');
    window.scrollTo(0, 0);
    const matches = state.articles.filter(article => article.id === id || article.legacyId === id || article.aliases.includes(id));
    const item = matches.length === 1 ? matches[0] : null;
    if (state.publicStatus === 'error') {
      articleDetail.innerHTML = '<div class="empty" role="alert"><h1>动态暂时无法读取</h1><p>公开数据加载失败，请重试。</p><button class="secondary-button" id="retry-detail" type="button">重新加载</button></div>';
      document.title = '动态详情 | 密码学动态';
    } else if (item && state.publicStatus === 'ready') renderDetail(item);
    else if (matches.length > 1 && state.publicStatus === 'ready') {
      articleDetail.innerHTML = `<div class="empty"><h1>链接对应多条动态</h1><p>旧链接存在冲突，请选择要阅读的动态。</p>${matches.map(candidate => `<p><a href="${articleHref(candidate)}">${escapeHTML(candidate.title)} · ${escapeHTML(candidate.source)}</a></p>`).join('')}</div>`;
      document.title = '选择动态 | 密码学动态';
    }
    else {
      articleDetail.innerHTML = state.publicStatus === 'ready'
        ? '<div class="empty"><h1>没有找到这条动态</h1><p>链接可能已失效，或该内容尚未公开发布。</p><a class="primary-button" href="#reading">返回阅读索引</a></div>'
        : '<div class="empty" role="status"><h1>正在读取动态</h1><p>公开内容加载后将显示详情。</p></div>';
      document.title = '动态详情 | 密码学动态';
    }
  }

  function route(initial = false) {
    const previousRoute = state.route;
    const articleMatch = window.location.hash.match(/^#article=([a-z0-9_-]+)(?:\?.*)?$/i);
    const eventMatch = window.location.hash.match(/^#event=([a-z0-9_-]+)$/i);
    const nextRoute = window.location.hash === '#review' ? 'review' : articleMatch ? 'detail' : eventMatch ? 'event' : 'reading';
    if (nextRoute !== 'event') eventView.hidden = true;
    if (nextRoute === 'review') showReview();
    else if (nextRoute === 'detail') showDetail(articleMatch[1]);
    else if (nextRoute === 'event') showEvent(eventMatch[1]);
    else showReading(previousRoute === 'detail');
    state.route = nextRoute;
    if (!initial && nextRoute !== previousRoute && !(nextRoute === 'reading' && previousRoute === 'detail')) $('#main').focus({ preventScroll: true });
  }

  // Event records are curated independently of articles; no association is inferred.
  function renderEvents() {
    eventsList.setAttribute('aria-busy', 'false');
    if (state.eventsStatus !== 'ready' || !state.events.length) {
      eventsList.innerHTML = '<p class="quiet-note">暂无可展示的事件专题。</p>';
      return;
    }
    eventsList.innerHTML = `<div class="event-grid">${state.events.map(item => `<article class="event-card"><h3><a href="#event=${item.routeId}">${escapeHTML(item.title)}</a></h3>${item.summary ? `<p>${escapeHTML(item.summary)}</p>` : ''}<span>${item.timeline.length} 条时间线记录</span></article>`).join('')}</div>`;
  }

  function showEvent(id) {
    readingView.hidden = true;
    detailView.hidden = true;
    eventView.hidden = false;
    reviewView.hidden = true;
    setNavigation('reading');
    window.scrollTo(0, 0);
    const item = state.events.find(event => event.routeId === id);
    if (!item) {
      eventDetail.innerHTML = state.eventsStatus === 'loading'
        ? '<div class="empty" role="status"><h1>正在读取事件专题</h1></div>'
        : '<div class="empty"><h1>没有找到这个事件专题</h1><p>该事件可能尚未公开或链接已失效。</p><a class="primary-button" href="#reading">返回阅读索引</a></div>';
      document.title = '事件专题 | 密码学动态';
      return;
    }
    const records = item.timeline.map(entry => `<li class="timeline-entry">
      <div class="timeline-date">${entry.date ? `<time>${escapeHTML(entry.date)}</time>` : '时间未注明'}</div>
      <div class="timeline-content"><h3>${escapeHTML(entry.title)}</h3>${entry.summary ? `<p>${escapeHTML(entry.summary)}</p>` : ''}
      ${entry.sources.length ? `<div class="timeline-sources"><h4>来源</h4><ul>${entry.sources.map(source => `<li><strong>${escapeHTML(source.name || '来源未注明')}</strong>${source.role ? `<span> · ${escapeHTML(source.role)}</span>` : ''}${source.date ? `<span> · ${escapeHTML(source.date)}</span>` : ''}${source.title ? `<span> · ${escapeHTML(source.title)}</span>` : ''}${source.url ? ` · ${externalLink(source.url, '阅读原文', '', source.title || source.name)}` : '<span> · 未提供可用链接</span>'}</li>`).join('')}</ul></div>` : '<p class="quiet-note">未提供来源记录。</p>'}</div>
    </li>`).join('');
    eventDetail.innerHTML = `<article class="event-detail"><header class="detail-header"><p class="section-label">事件专题</p><h1>${escapeHTML(item.title)}</h1>${item.summary ? `<p class="detail-summary">${escapeHTML(item.summary)}</p>` : ''}</header><section aria-labelledby="timeline-title"><h2 id="timeline-title">多来源时间线</h2><p class="quiet-note">按编辑提供的顺序展示；来源角色与时间由专题记录提供。</p>${records ? `<ol class="event-timeline">${records}</ol>` : '<p class="quiet-note">暂无时间线记录。</p>'}</section></article>`;
    document.title = `${item.title} | 密码学动态`;
  }

  async function loadEvents() {
    try {
      const response = await fetch('./events.json', { cache: 'no-store' });
      if (!response.ok) throw new Error('unavailable');
      const data = await response.json();
      const raw = Array.isArray(data) ? data : data && data.events;
      if (!Array.isArray(raw)) throw new Error('invalid');
      const ids = new Set();
      state.events = raw.filter(item => item && typeof item === 'object' && item.confirmed === true && text(item.id) && text(item.title)).filter(item => {
        const id = text(item.id);
        if (ids.has(id)) return false;
        ids.add(id);
        return true;
      }).map(item => ({
        routeId: stableId('event', item.id), title: text(item.title), summary: text(item.summary),
        timeline: (Array.isArray(item.timeline) ? item.timeline : []).filter(entry => entry && typeof entry === 'object' && text(entry.title)).map(entry => ({
          title: text(entry.title), date: text(entry.date), summary: text(entry.summary),
          sources: (Array.isArray(entry.sources) ? entry.sources : []).filter(source => source && typeof source === 'object').map(source => ({
            name: text(source.name), role: text(source.role), date: text(source.date), title: text(source.title), url: safeUrl(source.url)
          }))
        }))
      }));
      state.eventsStatus = 'ready';
    } catch {
      state.events = [];
      state.eventsStatus = 'unavailable';
    }
    renderEvents();
    if (state.route === 'event') route(true);
  }

  async function requestJSON(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      headers: {
        Accept: 'application/json',
        ...(state.reviewToken ? { 'X-Review-Token': state.reviewToken } : {}),
        ...(options.headers || {})
      }
    });
    const contentType = response.headers.get('content-type') || '';
    const data = response.status === 204 || !contentType.includes('application/json') ? null : await response.json();
    if (!response.ok) {
      const message = data && typeof data === 'object' ? first(data.error, data.message) : '';
      throw new Error(message || `请求失败（HTTP ${response.status}）`);
    }
    return data;
  }

  function collectionFrom(data, key) {
    if (Array.isArray(data)) return data;
    if (!data || typeof data !== 'object') throw new Error('响应中未找到内容数组');
    const collection = [data.items, data[key], data.results, data.data].find(Array.isArray);
    if (!collection) throw new Error('响应中未找到内容数组');
    return collection;
  }

  function normalizeReviewItem(item, index) {
    const sourceObject = typeof item.source === 'object' && item.source ? item.source : {};
    return {
      defaultReview: typeof item.default_review === 'boolean' ? item.default_review : null,
      baseline: item.baseline === true || item.baseline === 1,
      key: first(item.id, item.item_id, item.draft_id, item.candidate_id, item.uuid, index),
      id: first(item.id, item.item_id, item.draft_id, item.uuid),
      title: first(item.title, item.headline, item.name, '未命名内容'),
      summary: first(item.summary, item.description, item.abstract, item.excerpt, '暂无摘要。'),
      body: first(item.body, item.content),
      category: first(item.category, item.topic),
      source: first(sourceObject.name, item.source_name, item.publisher, item.organization, item.source, item.source_id, '来源未注明'),
      date: first(item.date, item.published_at, item.publishedAt, item.published, item.created_at, item.updated),
      url: safeUrl(first(item.url, item.link, item.source_url, sourceObject.url)),
      status: first(item.status, item.state, item.draft_status, item.queue)
    };
  }

  function reviewItemHTML(item, isDraft) {
    const published = /published|已发布/i.test(item.status);
    return `<article class="review-item">
      <div class="review-item-heading">
        <div>
          ${item.status ? `<span class="review-state">${escapeHTML(item.status)}</span>` : ''}${!isDraft && item.baseline ? '<span class="review-state"> · 历史基线</span>' : ''}
          <h3${languageAttribute(item.title)}>${escapeHTML(item.title)}</h3>
        </div>
        <div class="review-actions">${item.id && !published ? `<button class="secondary-button" type="button" data-edit-id="${escapeHTML(item.id)}">${isDraft ? '重新编辑' : '读取原文并编辑'}</button>` : ''}
        ${isDraft && item.id && !published ? `<button class="primary-button publish-button" type="button" data-publish-id="${escapeHTML(item.id)}">审核并发布</button>` : ''}</div>
      </div>
      <p class="review-summary">${escapeHTML(item.summary)}</p>
      ${item.body ? `<details class="review-body"><summary>查看草稿正文</summary><p>${escapeHTML(item.body)}</p></details>` : ''}
      <div class="review-meta"><strong>${escapeHTML(item.source)}</strong>${item.category ? `<span>${escapeHTML(item.category)}</span>` : ''}${timeHTML(item.date)}${externalLink(item.url, '核对原文', '', item.title)}</div>
      ${isDraft && !item.id && !published ? '<p class="review-warning">此草稿缺少 ID，无法发布。请由后端补充稳定标识。</p>' : ''}
    </article>`;
  }

  function renderCandidates() {
    const scoped = state.showAllCandidates || !state.candidateScopeAvailable
      ? state.candidates : state.candidates.filter(item => item.defaultReview);
    const visible = scoped.slice(0, state.candidateVisible);
    const remaining = scoped.length - visible.length;
    const toggle = $('#candidate-scope');
    toggle.hidden = !state.candidateScopeAvailable;
    toggle.textContent = state.showAllCandidates ? '只看新候选' : '查看历史及其他候选';
    toggle.setAttribute('aria-pressed', String(state.showAllCandidates));
    $('#candidate-scope-note').textContent = state.candidateScopeAvailable
      ? state.showAllCandidates ? '显示全部候选，包括历史基线、已排除和已发布内容。' : '默认显示新候选，不含历史基线、已排除和已发布内容。'
      : '服务未提供完整的默认审核标记，暂显示全部候选。';
    $('#candidate-count').textContent = `${scoped.length} 条${state.candidateScopeAvailable ? ` / 全部 ${state.candidates.length} 条` : ''}`;
    candidatesList.innerHTML = visible.length
      ? visible.map(item => reviewItemHTML(item, false)).join('')
      : `<div class="review-empty"><p>${state.candidateScopeAvailable && !state.showAllCandidates ? '暂无新候选，可查看历史及其他候选。' : '暂无候选资料。可手动执行一次扫描后重新读取。'}</p></div>`;
    if (remaining > 0) {
      candidatesList.insertAdjacentHTML('beforeend', `<button class="secondary-button load-more" id="candidate-more" type="button">再显示 ${Math.min(40, remaining)} 条（剩余 ${remaining} 条）</button>`);
    }
  }

  function reviewErrorHTML(kind) {
    return `<div class="review-empty"><p>${escapeHTML(kind)}暂时无法读取。公开阅读不受影响。</p><p>请检查本地服务与审核令牌，然后点击“重新读取”。</p></div>`;
  }

  function renderHealth(data) {
    const details = $('#health-details');
    details.hidden = true;
    details.innerHTML = '';
    if (!data || !Array.isArray(data.sources)) {
      apiStatus.textContent = '审核服务已连接，但健康状态格式不可用。';
      apiStatus.classList.add('is-error');
      return;
    }
    const sources = data.sources.filter(source => source && typeof source === 'object');
    const counts = { ok: 0, error: 0, running: 0, disabled: 0, unknown: 0 };
    for (const source of sources) {
      if (source.enabled === false) counts.disabled++;
      else if (source.status === 'ok') counts.ok++;
      else if (source.status === 'error') counts.error++;
      else if (source.status === 'running') counts.running++;
      else counts.unknown++;
    }
    const unknownEnabled = sources.filter(source => typeof source.enabled !== 'boolean').length;
    const gaps = Array.isArray(data.gaps) ? data.gaps : null;
    apiStatus.textContent = `审核服务已连接：来源记录 ${sources.length} 个，最近记录正常 ${counts.ok}，失败 ${counts.error}，运行中 ${counts.running}，已知停用 ${counts.disabled}，其他状态 ${counts.unknown}；启用状态未知 ${unknownEnabled}；${gaps ? `缺口记录 ${gaps.length} 条` : '缺口数据不可用'}。${unknownEnabled ? '服务未提供这些来源的启用状态，不能判断是否停用；其状态为历史记录。' : ''}`;
    apiStatus.classList.toggle('is-error', counts.error > 0 || gaps === null);
    const statusName = status => ({ok: '正常', error: '失败', running: '运行中'}[status] || `其他（${text(status) || '未记录'}）`);
    const sourceRows = sources.map(source => {
      const enabled = source.enabled === false ? '已停用' : source.enabled === true ? '已启用' : '启用状态未知';
      return `<li><strong>${escapeHTML(first(source.name, source.id, '未命名来源'))}</strong>：${enabled}；最近记录 ${escapeHTML(statusName(source.status))}${source.last_attempt ? `；尝试 ${escapeHTML(source.last_attempt)}` : ''}${source.last_success ? `；成功 ${escapeHTML(source.last_success)}` : ''}${source.error ? `；错误 ${escapeHTML(source.error)}` : ''}</li>`;
    }).join('');
    const gapRows = gaps && gaps.map(gap => `<li>${escapeHTML(first(gap.source_id, '未知来源'))}：${escapeHTML(first(gap.from_time, '未知起点'))} 至 ${escapeHTML(first(gap.to_time, '未知终点'))}${gap.reason ? `；${escapeHTML(gap.reason)}` : ''}</li>`).join('');
    details.innerHTML = `<details><summary>查看来源状态与缺口</summary><h3>来源记录</h3>${sourceRows ? `<ul>${sourceRows}</ul>` : '<p>暂无来源记录；这不代表所有来源正常。</p>'}<h3>缺口记录</h3>${gaps ? (gapRows ? `<ul>${gapRows}</ul>` : '<p>没有已记录的缺口。</p>') : '<p>服务未提供缺口数据。</p>'}</details>`;
    details.hidden = false;
  }

  async function loadReview() {
    if (state.reviewLoading) return;
    state.reviewLoaded = true;
    const request = ++state.reviewRequest;
    if (!state.reviewToken) {
      apiStatus.textContent = '请输入本地服务终端显示的审核令牌。令牌不会写入网页或持久存储。';
      apiStatus.classList.remove('is-error');
      $('#candidate-count').textContent = '需认证';
      $('#draft-count').textContent = '需认证';
      candidatesList.innerHTML = '<div class="review-empty"><p>连接审核服务后读取候选资料。</p></div>';
      draftsList.innerHTML = '<div class="review-empty"><p>连接审核服务后读取私有草稿。</p></div>';
      return;
    }

    state.reviewLoading = true;
    retryReviewButton.disabled = true;
    apiStatus.classList.remove('is-error');
    apiStatus.textContent = '正在读取服务健康状态、候选资料与私有草稿';
    $('#health-details').hidden = true;
    $('#candidate-scope').hidden = true;
    $('#candidate-scope-note').textContent = '';
    candidatesList.setAttribute('aria-busy', 'true');
    draftsList.setAttribute('aria-busy', 'true');
    candidatesList.innerHTML = '<div class="review-empty" role="status">正在读取候选资料</div>';
    draftsList.innerHTML = '<div class="review-empty" role="status">正在读取草稿</div>';
    $('#candidate-count').textContent = '';
    $('#draft-count').textContent = '';

    const [statusResult, itemsResult] = await Promise.allSettled([
      requestJSON('/health'),
      requestJSON('/items')
    ]);

    if (request !== state.reviewRequest) return;
    if (statusResult.status === 'fulfilled') {
      renderHealth(statusResult.value);
    } else {
      apiStatus.textContent = `审核服务未连接（${statusResult.reason.message}）。请检查服务与令牌；公开阅读仍可正常使用。`;
      apiStatus.classList.add('is-error');
    }

    let draftResults = [];
    if (itemsResult.status === 'fulfilled') {
      try {
        const items = collectionFrom(itemsResult.value, 'items').filter(item => item && typeof item === 'object');
        state.candidates = items.map(normalizeReviewItem);
        state.candidateVisible = 40;
        state.candidateScopeAvailable = state.candidates.every(item => item.defaultReview !== null);
        renderCandidates();
        const withDrafts = items.filter(item => text(item.draft_status) === 'draft');
        draftResults = await Promise.allSettled(withDrafts.map(item =>
          requestJSON(`/items/${encodeURIComponent(item.id)}/draft`)
        ));
      } catch (error) {
        candidatesList.innerHTML = reviewErrorHTML(`候选资料：${error.message}`);
        $('#candidate-count').textContent = '读取失败';
        draftsList.innerHTML = reviewErrorHTML('草稿');
        $('#draft-count').textContent = '读取失败';
        state.reviewLoading = false;
        retryReviewButton.disabled = false;
        candidatesList.setAttribute('aria-busy', 'false');
        draftsList.setAttribute('aria-busy', 'false');
        return;
      }
    } else {
      candidatesList.innerHTML = reviewErrorHTML(`候选资料：${itemsResult.reason.message}`);
      $('#candidate-count').textContent = '未连接';
    }

    if (request !== state.reviewRequest) return;
    state.reviewLoading = false;
    retryReviewButton.disabled = false;
    candidatesList.setAttribute('aria-busy', 'false');
    draftsList.setAttribute('aria-busy', 'false');

    if (itemsResult.status !== 'fulfilled') {
      draftsList.innerHTML = reviewErrorHTML('草稿');
      $('#draft-count').textContent = '未连接';
      return;
    }
    const failedDrafts = draftResults.filter(result => result.status === 'rejected');
    state.drafts = draftResults.filter(result => result.status === 'fulfilled' && result.value)
      .map(result => normalizeReviewItem(result.value));
    $('#draft-count').textContent = `${state.drafts.length} 条`;
    draftsList.innerHTML = state.drafts.length
      ? state.drafts.map(item => reviewItemHTML(item, true)).join('')
      : '<div class="review-empty"><p>暂无待发布草稿。</p></div>';
    if (failedDrafts.length) {
      draftsList.insertAdjacentHTML('beforeend', `<div class="review-warning">另有 ${failedDrafts.length} 条草稿读取失败：${escapeHTML(failedDrafts[0].reason.message)}</div>`);
    }
  }

  const draftFields = ['title', 'summary', 'category', 'source', 'date'];
  function captureUnsaved() {
    if (!state.editingId || !state.editorBaseline) return;
    const form = $('#draft-form');
    const values = Object.fromEntries(draftFields.map(field => [field, form.elements[field].value]));
    if (JSON.stringify(values) !== state.editorBaseline) state.unsaved.set(state.editingId, values);
    else state.unsaved.delete(state.editingId);
  }

  async function editItem(id) {
    if (state.saving) return;
    const item = state.candidates.find(candidate => candidate.id === id);
    if (!item) return;
    captureUnsaved();
    state.editingId = id;
    state.editorBaseline = '';
    const request = ++state.editorRequest;
    const editor = $('#draft-editor');
    const form = $('#draft-form');
    editor.hidden = false;
    $('#editor-item').textContent = `候选：${item.title}`;
    $('#original-content').hidden = true;
    $('#original-status').textContent = '正在读取原文…';
    $('#draft-status').textContent = '正在读取草稿…';
    form.querySelector('button').disabled = true;
    form.reset();
    editor.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const [original, draft] = await Promise.allSettled([
      requestJSON(`/items/${encodeURIComponent(id)}/original`),
      requestJSON(`/items/${encodeURIComponent(id)}/draft`)
    ]);
    if (request !== state.editorRequest) return;
    if (original.status === 'fulfilled' && original.value && typeof original.value.content === 'string') {
      const url = safeUrl(original.value.url);
      $('#original-source').innerHTML = `原文来源：${url ? externalLink(url, url) : '未提供可用链接'}`;
      $('#original-text').textContent = original.value.content;
      $('#original-content').hidden = false;
      $('#original-status').textContent = '原文已读取。';
    } else {
      $('#original-status').textContent = `原文读取失败：${original.status === 'rejected' ? original.reason.message : '响应格式不正确'}。可检查来源后重新选择候选。`;
    }
    if (draft.status === 'rejected') {
      $('#draft-status').textContent = `草稿读取失败：${draft.reason.message}。请重新选择后再编辑，避免覆盖已有内容。`;
      return;
    }
    const parsedDate = Date.parse(item.date);
    const defaultDate = Number.isFinite(parsedDate) ? new Date(parsedDate).toISOString().slice(0, 10) : item.date;
    const values = draft.value || { title: item.title, source: item.source, date: defaultDate };
    const initial = Object.fromEntries(draftFields.map(field => [field, values[field] || '']));
    state.editorBaseline = JSON.stringify(initial);
    const displayed = state.unsaved.get(id) || initial;
    for (const field of draftFields) form.elements[field].value = displayed[field];
    $('#draft-status').textContent = state.unsaved.has(id) ? '已恢复未保存的编辑。' : draft.value ? '已载入保存的草稿。' : '请根据原文填写草稿。';
    form.querySelector('button').disabled = false;
  }

  async function saveDraft(event) {
    event.preventDefault();
    if (!state.editingId || state.saving) return;
    const form = event.currentTarget;
    const id = state.editingId;
    const values = Object.fromEntries(['title', 'summary', 'category', 'source', 'date'].map(field => [field, form.elements[field].value.trim()]));
    if (Object.values(values).some(value => !value)) {
      $('#draft-status').textContent = '请填写所有字段。';
      return;
    }
    state.saving = true;
    form.querySelector('button').disabled = true;
    $('#draft-status').textContent = '正在保存草稿…';
    try {
      await requestJSON(`/items/${encodeURIComponent(id)}/draft`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values) });
      state.unsaved.delete(id);
      state.editorBaseline = JSON.stringify(values);
      captureUnsaved();
      $('#draft-status').textContent = '草稿已保存，尚未发布。';
      await loadReview();
    } catch (error) {
      $('#draft-status').textContent = `保存失败：${error.message}。表单内容已保留。`;
    } finally {
      state.saving = false;
      form.querySelector('button').disabled = false;
    }
  }

  async function openPublishDialog(id) {
    const draft = state.drafts.find(item => item.id === id);
    if (!draft || state.publishing) return;
    captureUnsaved();
    if (state.unsaved.has(id)) {
      publishStatus.textContent = '此草稿有未保存的编辑，请先保存或撤销后再审核发布。';
      return;
    }
    state.pendingDraft = draft;
    const request = ++state.publishRequest;
    publishError.hidden = true;
    publishError.textContent = '';
    const preview = $('#publish-draft-preview');
    preview.textContent = '正在读取最新草稿…';
    confirmPublishButton.disabled = true;
    cancelPublishButton.disabled = false;
    publishDialog.showModal();
    try {
      const latest = await requestJSON(`/items/${encodeURIComponent(id)}/draft`);
      if (!publishDialog.open || request !== state.publishRequest || state.pendingDraft !== draft) return;
      if (!latest || latest.status !== 'draft') throw new Error('草稿不存在或已发布');
      if (!/^[0-9a-f]{64}$/.test(latest.hash || '')) throw new Error('草稿版本不可用，请重新审核');
      const fields = [['标题', latest.title], ['摘要', latest.summary], ['分类', latest.category], ['来源', latest.source], ['日期', latest.date], ['原文链接', latest.url]];
      preview.innerHTML = `<dl>${fields.map(([label, value]) => `<div><dt>${escapeHTML(label)}</dt><dd>${escapeHTML(value)}</dd></div>`).join('')}</dl>`;
      state.pendingDraft = { ...normalizeReviewItem(latest), hash: latest.hash };
      confirmPublishButton.disabled = false;
    } catch (error) {
      if (!publishDialog.open || request !== state.publishRequest) return;
      preview.textContent = '';
      publishError.textContent = `草稿读取失败：${error.message}。请关闭后重试。`;
      publishError.hidden = false;
    }
  }

  async function publishDraft() {
    const draft = state.pendingDraft;
    if (!draft || state.publishing) return;
    state.publishing = true;
    confirmPublishButton.disabled = true;
    cancelPublishButton.disabled = true;
    confirmPublishButton.textContent = '正在发布';
    publishError.hidden = true;
    try {
      await requestJSON(`/items/${encodeURIComponent(draft.id)}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approve: true, expected_hash: draft.hash })
      });
      publishDialog.close();
      if (state.editingId === draft.id) {
        state.editorRequest++;
        state.editingId = '';
        $('#draft-editor').hidden = true;
      }
      publishStatus.textContent = `发布请求已成功：${draft.title}。正在重新读取公开数据。`;
      state.pendingDraft = null;
      await Promise.all([loadReview(), loadPublic()]);
      publishStatus.textContent = state.publicStatus === 'ready'
        ? `发布请求已成功：${draft.title}。公开数据已从服务端重新读取。`
        : `发布请求已成功：${draft.title}，但公开数据重新读取失败，请重试。`;
    } catch (error) {
      publishError.textContent = `发布结果需核实：${error.message}。若草稿已变更，请关闭后重新审核；网络中断时请重新读取状态并核对公开内容。`;
      confirmPublishButton.disabled = true;
      state.pendingDraft = null;
      publishError.hidden = false;
    } finally {
      state.publishing = false;
      confirmPublishButton.disabled = !state.pendingDraft;
      cancelPublishButton.disabled = false;
      confirmPublishButton.textContent = '确认发布';
    }
  }

  async function loadPublic() {
    const request = ++state.publicRequest;
    state.publicStatus = 'loading';
    if (state.route === 'detail') route(true);
    list.setAttribute('aria-busy', 'true');
    dataStatus.textContent = '正在读取公开内容';
    try {
      const response = await fetch('./research-data.json', { cache: 'no-store' });
      if (!response.ok) throw new Error('公开数据文件不可用');
      const data = await response.json();
      const raw = Array.isArray(data) ? data : [data.articles, data.items, data.entries, data.posts, data.resources].find(Array.isArray);
      if (!raw) throw new Error('公开数据格式无法识别');
      if (request !== state.publicRequest) return;
      state.articles = raw.filter(item => item && typeof item === 'object').map(normalize)
        .filter(item => item.title)
        .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
      state.loaded = true;
      state.publicStatus = 'ready';
      restoreFiltersFromURL();
      dataStatus.textContent = `已收录 ${state.articles.length} 条 · 非实时更新`;
      renderFilters();
      syncURL();
      renderPublic();
      if (state.route === 'detail') route(true);
    } catch (error) {
      if (request !== state.publicRequest) return;
      state.loaded = true;
      state.publicStatus = 'error';
      state.articles = [];
      list.innerHTML = '';
      list.setAttribute('aria-busy', 'false');
      featured.hidden = true;
      resultCount.textContent = '公开内容暂不可用';
      dataStatus.textContent = '数据暂不可用 · 非实时更新';
      empty.hidden = false;
      empty.innerHTML = `<p>${escapeHTML(error.message)}。搜索和筛选条件已保留。</p><button class="secondary-button" id="reload-public" type="button">重新加载</button>`;
      if (state.route === 'detail') route(true);
    }
  }

  const revisionForm = $('#revision-form');
  const revisionSelect = $('#revision-select');
  const revisionDialog = $('#revision-dialog');
  const revisionFields = ['title', 'summary', 'category', 'source', 'date'];
  const revisionValues = () => Object.fromEntries(revisionFields.map(key => [key, revisionForm.elements[key].value]));
  const revisionSnapshot = () => JSON.stringify({values: revisionValues(), note: revisionForm.elements.note.value});
  const revisionDirty = () => !revisionForm.hidden && revisionSnapshot() !== state.revisionBaseline;
  function selectRevision() {
    const record = state.publishedRecords.find(item => String(item.index) === revisionSelect.value);
    if (!record) return;
    revisionFields.forEach(key => { revisionForm.elements[key].value = record.article[key]; });
    revisionForm.elements.note.value = '';
    state.revisionSelection = revisionSelect.value;
    state.revisionBaseline = revisionSnapshot();
  }
  $('#load-published').addEventListener('click', async () => {
    if (revisionDirty() && !window.confirm('重新读取会丢弃未保存的修订，确定继续吗？')) return;
    const status = $('#revision-status');
    if (!state.reviewToken) { status.textContent = '请先连接审核服务。'; return; }
    status.textContent = '正在读取公开文章…';
    try {
      const records = await requestJSON('/published');
      if (!Array.isArray(records)) throw new Error('文章列表格式不可用');
      state.publishedRecords = records;
      revisionSelect.innerHTML = records.map(record => `<option value="${record.index}">${escapeHTML(record.article.title)}</option>`).join('');
      revisionForm.hidden = !records.length;
      if (records.length) selectRevision();
      status.textContent = records.length ? `已读取 ${records.length} 条可安全修订的文章。` : '暂无可安全修订的文章。';
    } catch (error) { status.textContent = `读取失败：${error.message}。`; }
  });
  revisionSelect.addEventListener('change', () => {
    if (revisionDirty() && !window.confirm('切换文章会丢弃未保存的修订，确定继续吗？')) { revisionSelect.value = state.revisionSelection; return; }
    selectRevision();
  });
  revisionForm.addEventListener('submit', event => {
    event.preventDefault();
    const record = state.publishedRecords.find(item => String(item.index) === revisionSelect.value);
    if (!record || state.revisionSaving) return;
    const values = revisionValues();
    const note = revisionForm.elements.note.value.trim();
    const emptyField = revisionFields.find(key => !values[key].trim()) || (!note ? 'note' : '');
    if (emptyField) {
      $('#revision-status').textContent = '请填写非空的文章字段和修订说明。';
      revisionForm.elements[emptyField].focus();
      return;
    }
    if (revisionFields.every(key => values[key].trim() === record.article[key])) { $('#revision-status').textContent = '内容没有变化，不创建修订记录。'; return; }
    state.revisionPending = {index: record.index, expected_hash: record.hash, values, note};
    const labels = {title:'标题', summary:'摘要', category:'分类', source:'来源', date:'日期'};
    $('#revision-preview').innerHTML = revisionFields.map(key => `<div><strong>${labels[key]}</strong><p>原：${escapeHTML(record.article[key])}</p><p>新：${escapeHTML(values[key])}</p></div>`).join('') + `<div><strong>修订说明</strong><p>${escapeHTML(note)}</p></div>`;
    $('#revision-error').textContent = '';
    revisionDialog.showModal();
  });
  $('#cancel-revision').addEventListener('click', () => revisionDialog.close());
  revisionDialog.addEventListener('cancel', event => { if (state.revisionSaving) event.preventDefault(); });
  $('#confirm-revision').addEventListener('click', async () => {
    if (!state.revisionPending || state.revisionSaving) return;
    state.revisionSaving = true;
    $('#confirm-revision').disabled = true;
    $('#cancel-revision').disabled = true;
    try {
      await requestJSON('/published/revise', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...state.revisionPending, approve:true})});
      revisionDialog.close();
      revisionForm.hidden = true;
      state.revisionBaseline = '';
      $('#revision-status').textContent = '修订已提交；请重新读取文章后继续编辑。';
      await loadPublic();
    } catch (error) { $('#revision-error').textContent = `更新未确认：${error.message}。请核对公开内容并重新读取后审核；当前表单保留。`; }
    finally { state.revisionSaving = false; $('#confirm-revision').disabled = false; $('#cancel-revision').disabled = false; }
  });

  function handleFilterClick(event) {
    const button = event.target.closest('[data-filter-group]');
    if (!button) return;
    if (button.dataset.filterGroup === 'type') state.type = button.dataset.filterValue;
    else state.topic = button.dataset.filterValue;
    syncURL();
    renderPublic();
  }

  $('.skip-link').addEventListener('click', event => {
    event.preventDefault();
    $('#main').focus();
  });
  typeFilters.addEventListener('click', handleFilterClick);
  topicFilters.addEventListener('click', handleFilterClick);
  search.addEventListener('input', () => {
    syncURL();
    renderPublic();
  });
  clearFiltersButton.addEventListener('click', clearFilters);
  empty.addEventListener('click', event => {
    if (event.target.closest('#empty-clear')) clearFilters();
    if (event.target.closest('#reload-public')) loadPublic();
  });
  reviewAuth.addEventListener('submit', event => {
    event.preventDefault();
    if (state.saving || state.publishing) return;
    captureUnsaved();
    if ((state.unsaved.size || revisionDirty()) && !window.confirm('切换令牌会清除未保存的编辑，确定继续吗？')) return;
    revisionForm.hidden = true;
    state.publishedRecords = [];
    state.unsaved.clear();
    state.reviewRequest++;
    state.reviewLoading = false;
    state.candidates = [];
    state.drafts = [];
    state.reviewToken = reviewTokenInput.value.trim();
    reviewTokenInput.value = '';
    state.editorRequest++;
    state.editingId = '';
    $('#draft-editor').hidden = true;
    loadReview();
  });
  retryReviewButton.addEventListener('click', () => {
    if (!state.reviewToken) reviewTokenInput.focus();
    loadReview();
  });
  $('#draft-form').addEventListener('submit', saveDraft);
  window.addEventListener('beforeunload', event => {
    captureUnsaved();
    if (state.unsaved.size || revisionDirty()) { event.preventDefault(); event.returnValue = ''; }
  });
  $('#candidate-scope').addEventListener('click', () => {
    state.showAllCandidates = !state.showAllCandidates;
    state.candidateVisible = 40;
    renderCandidates();
  });
  candidatesList.addEventListener('click', event => {
    const edit = event.target.closest('[data-edit-id]');
    if (edit) { editItem(edit.dataset.editId); return; }
    if (!event.target.closest('#candidate-more')) return;
    const firstNewIndex = state.candidateVisible;
    state.candidateVisible += 40;
    renderCandidates();
    const firstNewHeading = candidatesList.querySelectorAll('.review-item h3')[firstNewIndex];
    if (firstNewHeading) {
      firstNewHeading.tabIndex = -1;
      firstNewHeading.focus();
    }
  });
  draftsList.addEventListener('click', event => {
    const edit = event.target.closest('[data-edit-id]');
    if (edit) { editItem(edit.dataset.editId); return; }
    const button = event.target.closest('[data-publish-id]');
    if (button) openPublishDialog(button.dataset.publishId);
  });
  cancelPublishButton.addEventListener('click', () => publishDialog.close());
  confirmPublishButton.addEventListener('click', publishDraft);
  publishDialog.addEventListener('close', () => { state.publishRequest++; state.pendingDraft = null; });
  publishDialog.addEventListener('cancel', event => {
    if (state.publishing) event.preventDefault();
  });
  publishDialog.addEventListener('click', event => {
    if (event.target === publishDialog && !state.publishing) publishDialog.close();
  });
  articleDetail.addEventListener('click', async event => {
    if (event.target.closest('#retry-detail')) { loadPublic(); return; }
    if (!event.target.closest('#copy-detail-link')) return;
    const status = $('#detail-action-status');
    try {
      await navigator.clipboard.writeText(window.location.href);
      status.textContent = '详情链接已复制。';
    } catch {
      status.textContent = '无法自动复制，请从浏览器地址栏复制详情链接。';
    }
  });
  document.addEventListener('click', event => {
    if (event.target.closest('[data-article-link]') && !readingView.hidden) {
      state.readingScroll = window.scrollY;
      const link = event.target.closest('[data-article-link]');
      state.readingFocusId = link.dataset.articleId || '';
      state.readingFocusDetail = link.classList.contains('detail-link');
    }
  });
  document.addEventListener('keydown', event => {
    const tagName = document.activeElement.tagName;
    if (event.key === '/' && state.route === 'reading' && !event.metaKey && !event.ctrlKey && !event.altKey && !/INPUT|TEXTAREA|SELECT/.test(tagName)) {
      event.preventDefault();
      search.focus();
    }
    if (event.key === 'Escape' && document.activeElement === search && search.value) {
      search.value = '';
      syncURL();
      renderPublic();
    }
  });
  window.addEventListener('hashchange', () => {
    if (window.location.hash !== '#review') {
      restoreFiltersFromURL();
      if (state.loaded) renderPublic();
    }
    route();
  });

  route(true);
  loadPublic();
  loadEvents();
})();
