const PDFDocument = require('pdfkit');
const {
  COLLECTIONS,
  listAll,
  getById,
  getByIds,
  toDate,
} = require('../db/firestoreRepo');
const { getMemberPaymentSummaryMap } = require('./paymentService');
const {
  syncExpiredMemberships,
  getEffectiveMembershipStatus,
} = require('./membershipService');

function inDateRange(dateVal, startDate, endDate) {
  if (!startDate && !endDate) return true;
  const d = toDate(dateVal);
  if (!d) return false;
  if (startDate && d < new Date(startDate)) return false;
  if (endDate) {
    const end = new Date(endDate);
    end.setHours(23, 59, 59, 999);
    if (d > end) return false;
  }
  return true;
}

async function generateReportData({ type, startDate, endDate }) {
  await syncExpiredMemberships();
  const now = new Date();
  let effectiveStart = startDate ? new Date(startDate) : null;
  const effectiveEnd = endDate ? new Date(endDate) : null;

  if (!effectiveStart) {
    if (type === 'daily_revenue') {
      effectiveStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    } else if (type === 'weekly_revenue') {
      effectiveStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    } else if (type === 'monthly_revenue') {
      effectiveStart = new Date(now.getFullYear(), now.getMonth(), 1);
    } else if (type === 'yearly_revenue') {
      effectiveStart = new Date(now.getFullYear(), 0, 1);
    }
  }

  if (['daily_revenue', 'weekly_revenue', 'monthly_revenue', 'yearly_revenue'].includes(type)) {
    const payFilters = effectiveStart ? [['paymentDate', '>=', effectiveStart]] : [];
    const allPayments = await listAll(COLLECTIONS.PAYMENTS, payFilters, ['paymentDate', 'desc'], 1000);
    const payments = allPayments.filter(
      (p) => (p.paidAmount || 0) > 0 && inDateRange(p.paymentDate, effectiveStart, effectiveEnd)
    );
    const memberMap = await getByIds(
      COLLECTIONS.MEMBERS,
      payments.map((p) => p.member)
    );
    const totalCollected = payments.reduce((sum, p) => sum + (p.paidAmount || 0), 0);

    return {
      title: type.replace('_', ' ').toUpperCase(),
      summary: { count: payments.length, totalCollected },
      columns: ['Receipt #', 'Member ID', 'Member Name', 'Method', 'Paid Amount', 'Remaining', 'Date'],
      rows: payments.map((p) => {
        const m = memberMap.get(String(p.member));
        return [
          p.receiptNumber,
          m?.memberCode || '-',
          m?.fullName || '-',
          p.method,
          p.paidAmount,
          p.remainingAmount,
          new Date(p.paymentDate).toISOString().slice(0, 10),
        ];
      }),
    };
  }

  if (type === 'pending_fees') {
    const allPayments = await listAll(COLLECTIONS.PAYMENTS, [['remainingAmount', '>', 0]], null, 1000);
    const payments = allPayments
      .filter((p) => (p.remainingAmount || 0) > 0)
      .sort((a, b) => (b.remainingAmount || 0) - (a.remainingAmount || 0));
    const memberMap = await getByIds(
      COLLECTIONS.MEMBERS,
      payments.map((p) => p.member)
    );
    const totalPending = payments.reduce((s, p) => s + p.remainingAmount, 0);

    return {
      title: 'PENDING FEES REPORT',
      summary: { count: payments.length, totalPending },
      columns: ['Receipt #', 'Member ID', 'Member Name', 'Phone', 'Status', 'Total Fee', 'Paid', 'Remaining'],
      rows: payments.map((p) => {
        const m = memberMap.get(String(p.member));
        return [
          p.receiptNumber,
          m?.memberCode || '-',
          m?.fullName || '-',
          m?.whatsappNumber || m?.phone || '-',
          p.status,
          p.totalAmount,
          p.paidAmount,
          p.remainingAmount,
        ];
      }),
    };
  }

  if (type === 'active_members' || type === 'expired_memberships' || type === 'new_registrations') {
    const memberFilters = type === 'active_members' ? [['status', '==', 'active']] : [];
    let members = await listAll(COLLECTIONS.MEMBERS, memberFilters, ['createdAt', 'desc'], 1000);
    if (type === 'new_registrations') {
      const start = effectiveStart || new Date(now.getFullYear(), now.getMonth(), 1);
      members = members.filter((m) => inDateRange(m.registrationDate, start, effectiveEnd));
    }

    const memMap = await getByIds(
      COLLECTIONS.MEMBERSHIPS,
      members.map((m) => m.currentMembership)
    );
    const payMap = await getMemberPaymentSummaryMap(members.map((m) => m._id));

    const filtered = members.filter((m) => {
      const cm = m.currentMembership ? memMap.get(String(m.currentMembership)) : null;
      if (type === 'expired_memberships') {
        return getEffectiveMembershipStatus(cm, now) === 'expired';
      }
      return true;
    });

    return {
      title: type.replace('_', ' ').toUpperCase(),
      summary: { count: filtered.length },
      columns: ['Member ID', 'Full Name', 'Phone', 'Status', 'Package', 'Expiry Date', 'Pending Fee'],
      rows: filtered.map((m) => {
        const cm = m.currentMembership ? memMap.get(String(m.currentMembership)) : null;
        const pay = payMap.get(String(m._id));
        const effStatus = cm ? getEffectiveMembershipStatus(cm, now) : m.status;
        return [
          m.memberCode,
          m.fullName,
          m.phone,
          effStatus,
          cm?.packageName || 'None',
          effStatus === 'frozen'
            ? `Paused (${cm?.frozenRemainingDays || 0}d left)`
            : cm?.expiryDate
            ? new Date(cm.expiryDate).toISOString().slice(0, 10)
            : '-',
          pay ? pay.remainingBalance : 0,
        ];
      }),
    };
  }

  if (type === 'attendance') {
    const attFilters = effectiveStart ? [['checkInTime', '>=', effectiveStart]] : [];
    const allAtt = await listAll(COLLECTIONS.ATTENDANCE, attFilters, ['checkInTime', 'desc'], 1000);
    const records = allAtt.filter((a) => inDateRange(a.checkInTime, effectiveStart, effectiveEnd));
    const memberMap = await getByIds(
      COLLECTIONS.MEMBERS,
      records.map((a) => a.member)
    );

    return {
      title: 'ATTENDANCE REPORT',
      summary: { count: records.length },
      columns: ['Date', 'Member ID', 'Member Name', 'Check-in Time', 'Status'],
      rows: records.map((a) => {
        const m = memberMap.get(String(a.member));
        return [
          a.dateKey,
          m?.memberCode || '-',
          m?.fullName || '-',
          new Date(a.checkInTime).toISOString(),
          a.status,
        ];
      }),
    };
  }

  return { title: 'REPORT', summary: {}, columns: [], rows: [] };
}

function reportToCsv(report) {
  const escape = (val) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [report.columns.map(escape).join(',')];
  for (const row of report.rows) {
    lines.push(row.map(escape).join(','));
  }
  return lines.join('\n');
}

async function reportToPdfBuffer(report) {
  const settings = await getById(COLLECTIONS.SETTINGS, 'primary');
  const gymName = settings?.gymName || 'Fitness Freak';

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(18).text(gymName, { align: 'left' });
    doc.fontSize(13).fillColor('#16a34a').text(report.title);
    doc.fontSize(9).fillColor('#555555').text(`Generated: ${new Date().toISOString()}`);
    doc.moveDown(0.5);

    const summaryText = Object.entries(report.summary || {})
      .map(([k, v]) => `${k}: ${v}`)
      .join('   |   ');
    if (summaryText) {
      doc.fontSize(10).fillColor('#111111').text(summaryText);
      doc.moveDown(0.8);
    }

    doc.fontSize(9).fillColor('#000000').text(report.columns.join('  |  '));
    doc.moveTo(40, doc.y + 2).lineTo(555, doc.y + 2).stroke();
    doc.moveDown(0.4);

    for (const row of report.rows.slice(0, 500)) {
      doc.fontSize(8.5).fillColor('#222222').text(row.map((c) => String(c ?? '')).join('  |  '));
    }

    doc.end();
  });
}

module.exports = { generateReportData, reportToCsv, reportToPdfBuffer };
