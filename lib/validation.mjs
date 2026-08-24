import { isSupportedImageContentType } from "./s3.mjs";

export function parseSubmission(body) {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";

  if (name.length < 2 || name.length > 80) {
    return { error: "Enter a name between 2 and 80 characters." };
  }

  if (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    return { error: "Enter a valid email address." };
  }

  if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
    return { error: "Enter a valid international phone number." };
  }

  return { value: { name, email, phone } };
}

export function parseLoginRequest(body) {
  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (username.length < 1 || username.length > 40) {
    return { error: "Enter your username." };
  }

  if (password.length < 1 || password.length > 200) {
    return { error: "Enter your password." };
  }

  return { value: { username, password } };
}

const VALID_POST_CATEGORIES = ["deal_insight", "market_update", "question"];

function parseCompanyIdList(value, max) {
  if (value === undefined || value === null) return { value: [] };
  if (!Array.isArray(value) || value.length > max) return { error: true };

  const ids = [];
  for (const entry of value) {
    const parsed = Number.parseInt(entry, 10);
    if (!Number.isInteger(parsed) || parsed <= 0) return { error: true };
    if (!ids.includes(parsed)) ids.push(parsed);
  }
  return { value: ids };
}

export function parsePostBody(body) {
  const text = typeof body.body === "string" ? body.body.trim() : "";
  const imageKeys = Array.isArray(body.imageKeys) ? body.imageKeys : [];
  const category = typeof body.category === "string" ? body.category.trim() : "";

  if (!VALID_POST_CATEGORIES.includes(category)) {
    return { error: "Category must be 'deal_insight', 'market_update', or 'question'." };
  }

  if (text.length < 1 || text.length > 4000) {
    return { error: "Post text must be between 1 and 4000 characters." };
  }

  if (
    imageKeys.length > 6 ||
    imageKeys.some((key) => typeof key !== "string" || !key.startsWith("posts/"))
  ) {
    return { error: "Invalid image selection." };
  }

  const taggedCompanyIds = parseCompanyIdList(body.taggedCompanyIds, 10);
  if (taggedCompanyIds.error) {
    return { error: "taggedCompanyIds must be an array of up to 10 positive integers." };
  }

  return {
    value: {
      body: text,
      imageKeys,
      category,
      taggedCompanyIds: taggedCompanyIds.value,
    },
  };
}

export function parsePostUpdateBody(body) {
  const hasBody = typeof body.body === "string";
  const hasCategory = typeof body.category === "string";
  const hasTaggedCompanyIds = Object.prototype.hasOwnProperty.call(body, "taggedCompanyIds");

  if (!hasBody && !hasCategory && !hasTaggedCompanyIds) {
    return { error: "Nothing to update." };
  }

  const value = {};

  if (hasBody) {
    const text = body.body.trim();
    if (text.length < 1 || text.length > 4000) {
      return { error: "Post text must be between 1 and 4000 characters." };
    }
    value.body = text;
  }

  if (hasCategory) {
    const category = body.category.trim();
    if (!VALID_POST_CATEGORIES.includes(category)) {
      return { error: "Category must be 'deal_insight', 'market_update', or 'question'." };
    }
    value.category = category;
  }

  if (hasTaggedCompanyIds) {
    const taggedCompanyIds = parseCompanyIdList(body.taggedCompanyIds, 10);
    if (taggedCompanyIds.error) {
      return { error: "taggedCompanyIds must be an array of up to 10 positive integers." };
    }
    value.taggedCompanyIds = taggedCompanyIds.value;
  }

  return { value };
}

export function parseCommentBody(body) {
  const text = typeof body.body === "string" ? body.body.trim() : "";

  if (text.length < 1 || text.length > 1200) {
    return { error: "Comment must be between 1 and 1200 characters." };
  }

  let parentCommentId = null;
  if (body.parentCommentId !== undefined && body.parentCommentId !== null) {
    const parsed = Number.parseInt(body.parentCommentId, 10);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      return { error: "parentCommentId must be a positive integer." };
    }
    parentCommentId = parsed;
  }

  return { value: { body: text, parentCommentId } };
}

export function parsePresignRequest(body) {
  const files = Array.isArray(body.files) ? body.files : [];

  if (files.length < 1 || files.length > 6) {
    return { error: "Select between 1 and 6 images." };
  }

  const parsed = [];
  for (const file of files) {
    const contentType = typeof file?.contentType === "string" ? file.contentType : "";
    const fileName = typeof file?.fileName === "string" ? file.fileName.slice(0, 200) : "";

    if (!isSupportedImageContentType(contentType)) {
      return { error: "Images must be JPEG, PNG, WEBP, or GIF." };
    }

    parsed.push({ contentType, fileName });
  }

  return { value: { files: parsed } };
}

export function parseConnectionRequest(body) {
  const receiverUsername =
    typeof body.receiverUsername === "string" ? body.receiverUsername.trim() : "";

  if (!receiverUsername) {
    return { error: "receiverUsername is required." };
  }

  return { value: { receiverUsername } };
}

export function parseConnectionResponse(body) {
  const status = body.status;

  if (status !== "accepted" && status !== "rejected") {
    return { error: "status must be 'accepted' or 'rejected'." };
  }

  return { value: { status } };
}

export const ROLE_CATEGORY_OPTIONS = ["Family Offices", "Portfolio Managers", "Founders"];

// Editable profile fields are free text, so strip any HTML tags before they
// ever reach storage instead of trusting the client not to send markup.
function stripHtmlTags(value) {
  return value.replace(/<[^>]*>/g, "");
}

export function parseProfileUpdate(body) {
  const headline = stripHtmlTags(typeof body.headline === "string" ? body.headline.trim() : "");
  const firm = stripHtmlTags(typeof body.firm === "string" ? body.firm.trim() : "");
  const bio = stripHtmlTags(typeof body.bio === "string" ? body.bio.trim() : "");
  const roleCategory = typeof body.roleCategory === "string" ? body.roleCategory.trim() : "";
  const location = stripHtmlTags(typeof body.location === "string" ? body.location.trim() : "");

  if (headline.length > 160) {
    return { error: "Headline must be 160 characters or fewer." };
  }
  if (firm.length > 120) {
    return { error: "Firm must be 120 characters or fewer." };
  }
  if (bio.length > 500) {
    return { error: "Bio must be 500 characters or fewer." };
  }
  if (location.length > 80) {
    return { error: "Location must be 80 characters or fewer." };
  }
  if (!ROLE_CATEGORY_OPTIONS.includes(roleCategory)) {
    return { error: `Role category must be one of: ${ROLE_CATEGORY_OPTIONS.join(", ")}.` };
  }

  return { value: { headline, firm, bio, roleCategory, location } };
}
